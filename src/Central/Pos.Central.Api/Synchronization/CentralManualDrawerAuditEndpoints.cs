using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Pos.Application.Synchronization;
using Pos.Central.Persistence;

namespace Pos.Central.Api.Synchronization;

public static class CentralManualDrawerAuditEndpoints
{
    public const string Route = "/api/v1/manual-drawer-audits";
    public const int MaximumBodyBytes = 64 * 1024;
    public const string EndpointName = "IngestManualDrawerAudit";
    public static IEndpointRouteBuilder MapCentralManualDrawerAuditsIfEnabled(this IEndpointRouteBuilder endpoints, IConfiguration configuration)
    {
        if (configuration.GetValue<bool>(CentralManualDrawerAuditOptions.SectionName + ":Enabled"))
        {
            endpoints.MapPost(Route, HandleAsync).RequireAuthorization(CentralCloudIngestionAuthorizationDefaults.PolicyName)
                .WithMetadata(new RequestSizeLimitAttribute(MaximumBodyBytes)).WithName(EndpointName).ExcludeFromDescription();
        }
        return endpoints;
    }
    public static async Task<IResult> HandleAsync(HttpContext context, [FromServices] IManualDrawerAuditIngestionStore store,
        [FromServices] IPostgresManualDrawerAuditReadinessProbe readiness, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedCentralBranchIdentityResolver.TryResolve(context.User, out var identity)) { return TypedResults.Unauthorized(); }
        if (!context.Request.HasJsonContentType()) { return TypedResults.StatusCode(415); }
        if (context.Request.Query.Count != 0) { return TypedResults.BadRequest(new { error = "InvalidManualDrawerAudit" }); }
        if (context.Request.ContentLength > MaximumBodyBytes) { return TypedResults.StatusCode(413); }
        ManualDrawerAuditEnvelope audit;
        try
        {
            var bytes = new byte[MaximumBodyBytes + 1]; var length = 0;
            while (length < bytes.Length)
            {
                var read = await context.Request.Body.ReadAsync(bytes.AsMemory(length), token);
                if (read == 0) { break; }
                length += read;
            }
            if (length > MaximumBodyBytes) { return TypedResults.StatusCode(413); }
            audit = ManualDrawerAuditEnvelope.Parse(new UTF8Encoding(false, true).GetString(bytes, 0, length));
        }
        catch (Exception error) when (error is ArgumentException or JsonException or OverflowException or BadHttpRequestException)
        { return TypedResults.BadRequest(new { error = "InvalidManualDrawerAudit" }); }
        if (audit.BranchId != identity.BranchId) { return TypedResults.StatusCode(403); }
        try
        {
            if (!await readiness.IsReadyAsync(token)) { return TypedResults.StatusCode(503); }
            var result = await store.PersistAsync(audit, token);
            return result switch
            {
                ManualDrawerAuditPersistenceResult.Accepted => TypedResults.Ok(new Acknowledgement(1, audit.BranchId, audit.AuditId, audit.ContentSha256, "Accepted")),
                ManualDrawerAuditPersistenceResult.AlreadyAccepted => TypedResults.Ok(new Acknowledgement(1, audit.BranchId, audit.AuditId, audit.ContentSha256, "AlreadyAccepted")),
                ManualDrawerAuditPersistenceResult.Conflict => TypedResults.Conflict(new { error = "ManualDrawerAuditConflict" }),
                _ => TypedResults.StatusCode(503)
            };
        }
        catch (ManualDrawerAuditStoreUnavailableException) { return TypedResults.StatusCode(503); }
    }
    public sealed record Acknowledgement(int SchemaVersion, string BranchId, string AuditId, string ContentSha256, string Status);
}
