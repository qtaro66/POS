using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

/// <summary>Reuse immutable cold-schema bytes, never a writable database or connection.</summary>
internal static class ReadModelDatabaseFixture
{
    private static readonly Lazy<Task<byte[]>> Image = new(CreateImageAsync);

    public static async Task InitializeAsync(SqliteTableSessionCommandStore store)
    {
        if (File.Exists(store.DatabasePath))
        {
            // Reinitialization/migration guards remain real production behavior.
            await store.InitializeAsync();
            return;
        }

        var bytes = await Image.Value;
        Directory.CreateDirectory(Path.GetDirectoryName(store.DatabasePath)!);
        await using var file = new FileStream(store.DatabasePath, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        await file.WriteAsync(bytes);
    }

    private static async Task<byte[]> CreateImageAsync()
    {
        var directory = Path.Combine(Path.GetTempPath(), "pos-read-schema-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            var sourcePath = Path.Combine(directory, "cold.db");
            await new SqliteTableSessionCommandStore(sourcePath).InitializeAsync();
            var snapshotPath = Path.Combine(directory, "snapshot.db");
            await using (var source = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = sourcePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString()))
            await using (var snapshot = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = snapshotPath, Pooling = false }.ToString()))
            {
                await source.OpenAsync(); await snapshot.OpenAsync();
                source.BackupDatabase(snapshot);
            }
            return await File.ReadAllBytesAsync(snapshotPath);
        }
        finally { Directory.Delete(directory, recursive: true); }
    }
}
