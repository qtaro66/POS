using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Pos.Application.Synchronization;
using Pos.Central.Persistence;

namespace Pos.Central.Persistence.Tests;

public sealed class PostgresManualDrawerAuditTests
{
    private static ManualDrawerAuditEnvelope Envelope()
    {
        var content = JsonSerializer.Serialize(new
        {
            SchemaVersion = 1,
            Kind = "ManualOpen",
            Receipt = new
            {
                SchemaVersion = 1,
                BranchId = "branch",
                RequestId = "00000000-0000-4000-8000-000000000001",
                DrawerEventId = "branch:00000000-0000-4000-8000-000000000001:drawer-event:1",
                StoreSessionId = "store",
                ShiftId = "shift",
                QueuedAt = "2026-12-01T03:00:00.1234567Z"
            },
            RequesterEmployeeId = "requester",
            ApproverEmployeeId = "approver",
            DeviceId = "device",
            Status = "Pending",
            AttemptCount = 0,
            OccurredAt = "2026-12-01T03:00:00.1234567Z"
        });
        return ManualDrawerAuditEnvelope.Create("branch", "branch:00000000-0000-4000-8000-000000000001:drawer-event:1:Pending", content,
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content))));
    }
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Accepted_and_exact_retry_commit_before_result_without_rewriting_content(bool inserted)
    {
        var envelope = Envelope(); var session = new Session { Inserted = inserted, Matches = [PostgresManualDrawerAuditRecord.FromEnvelope(envelope)] };
        var result = await new PostgresManualDrawerAuditIngestionStore(new Factory(session)).PersistAsync(envelope);
        Assert.Equal(inserted ? ManualDrawerAuditPersistenceResult.Accepted : ManualDrawerAuditPersistenceResult.AlreadyAccepted, result);
        Assert.Equal(inserted ? new[] { "insert", "commit", "dispose" } : ["insert", "read", "commit", "dispose"], session.Calls);
        Assert.Equal(envelope.ContentJson, session.Audit!.ContentJson); Assert.Contains("1234567", session.Audit.ContentJson);
    }
    [Theory]
    [InlineData("json")]
    [InlineData("hash")]
    [InlineData("branch")]
    [InlineData("audit")]
    [InlineData("multiple")]
    public async Task Conflict_never_commits_or_overwrites(string change)
    {
        var original = PostgresManualDrawerAuditRecord.FromEnvelope(Envelope());
        var changed = change switch
        {
            "json" => original with { ContentJson = original.ContentJson + " " },
            "hash" => original with { ContentSha256 = new string('0', 64) },
            "branch" => original with { BranchId = "foreign" },
            "audit" => original with { AuditId = "foreign" },
            _ => original
        };
        var session = new Session { Matches = change == "multiple" ? [original, changed] : [changed] };
        Assert.Equal(ManualDrawerAuditPersistenceResult.Conflict,
            await new PostgresManualDrawerAuditIngestionStore(new Factory(session)).PersistAsync(Envelope()));
        Assert.Equal(new[] { "insert", "read", "dispose" }, session.Calls);
    }
    [Theory]
    [InlineData("open")]
    [InlineData("insert")]
    [InlineData("read")]
    [InlineData("commit")]
    public async Task Database_failure_never_acknowledges_and_disposes_if_opened(string stage)
    {
        var session = new Session { Failure = stage, Matches = [PostgresManualDrawerAuditRecord.FromEnvelope(Envelope())] };
        var factory = new Factory(session) { FailOpen = stage == "open" };
        await Assert.ThrowsAsync<ManualDrawerAuditStoreUnavailableException>(() => new PostgresManualDrawerAuditIngestionStore(factory).PersistAsync(Envelope()));
        if (stage != "open") Assert.Contains("dispose", session.Calls);
    }
    [Fact]
    public async Task Cancellation_and_missing_conflict_identity_fail_closed()
    {
        using var source = new CancellationTokenSource(); source.Cancel(); var session = new Session();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new PostgresManualDrawerAuditIngestionStore(new Factory(session)).PersistAsync(Envelope(), source.Token));
        Assert.Empty(session.Calls);
        await Assert.ThrowsAsync<ManualDrawerAuditStoreUnavailableException>(() => new PostgresManualDrawerAuditIngestionStore(new Factory(session)).PersistAsync(Envelope()));
        Assert.DoesNotContain("commit", session.Calls);
    }
    [Fact]
    public void Migration_and_sql_preserve_original_text_and_require_immutable_branch_identity()
    {
        var migration = Assert.Single(PostgresCentralMigrationCatalog.GetMigrations(), item => item.Version == 4);
        Assert.Equal("0004_manual_drawer_audits", migration.Name);
        Assert.Contains("PRIMARY KEY (branch_id,audit_id)", migration.Sql);
        Assert.Contains("BEFORE UPDATE OR DELETE", migration.Sql); Assert.Contains("RAISE EXCEPTION", migration.Sql);
        Assert.Contains("content_json text", migration.Sql); Assert.DoesNotContain("jsonb", migration.Sql);
        Assert.Equal(new[] { 4 }, PostgresCentralMigrationPlanner.Plan([new(1, "0001_branch_cloud_events"), new(2, "0002_closing_reports"), new(3, "0003_closing_report_contexts")]).Select(item => item.Version));
        Assert.Contains("@content_json", PostgresManualDrawerAuditSessionContract.TryInsertSql);
        Assert.Contains("ON CONFLICT DO NOTHING", PostgresManualDrawerAuditSessionContract.TryInsertSql);
        Assert.Contains("branch_id=@branch_id AND audit_id=@audit_id", PostgresManualDrawerAuditSessionContract.ReadIdentityMatchesSql);
        Assert.Contains("t.tgenabled='O'", NpgsqlPostgresManualDrawerAuditReadinessProbe.InspectSql);
        Assert.Contains("t.tgtype=27", NpgsqlPostgresManualDrawerAuditReadinessProbe.InspectSql);
    }
    [Fact]
    public async Task Durable_services_compose_without_opening_a_database()
    {
        var services = new ServiceCollection().AddPostgresManualDrawerAudits("Host=127.0.0.1;Database=synthetic_audits");
        await using var provider = services.BuildServiceProvider();
        Assert.IsType<PostgresManualDrawerAuditIngestionStore>(provider.GetRequiredService<IManualDrawerAuditIngestionStore>());
        Assert.IsType<NpgsqlPostgresManualDrawerAuditReadinessProbe>(provider.GetRequiredService<IPostgresManualDrawerAuditReadinessProbe>());
        Assert.Throws<ArgumentException>(() => new ServiceCollection().AddPostgresManualDrawerAudits(" "));
    }
    private sealed class Factory(Session session) : IPostgresManualDrawerAuditSessionFactory
    {
        internal bool FailOpen;
        public ValueTask<IPostgresManualDrawerAuditSession> OpenTransactionAsync(CancellationToken token = default) =>
            FailOpen ? throw new NpgsqlException("synthetic failure") : ValueTask.FromResult<IPostgresManualDrawerAuditSession>(session);
    }
    private sealed class Session : IPostgresManualDrawerAuditSession
    {
        internal bool Inserted;
        internal string? Failure;
        internal List<string> Calls { get; } = [];
        internal IReadOnlyList<PostgresManualDrawerAuditRecord> Matches = [];
        internal PostgresManualDrawerAuditRecord? Audit;
        private void Step(string stage) { Calls.Add(stage); if (Failure == stage) throw new NpgsqlException("synthetic failure"); }
        public Task<bool> TryInsertAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default) { Audit = audit; Step("insert"); return Task.FromResult(Inserted); }
        public Task<IReadOnlyList<PostgresManualDrawerAuditRecord>> ReadIdentityMatchesAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default) { Step("read"); return Task.FromResult(Matches); }
        public Task CommitAsync(CancellationToken token = default) { Step("commit"); return Task.CompletedTask; }
        public ValueTask DisposeAsync() { Calls.Add("dispose"); return ValueTask.CompletedTask; }
    }
}
