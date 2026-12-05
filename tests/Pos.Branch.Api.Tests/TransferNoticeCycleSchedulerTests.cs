using Pos.Branch.Api.Printing;

namespace Pos.Branch.Api.Tests;

public sealed class TransferNoticeCycleSchedulerTests
{
    [Fact]
    public async Task Backlogs_alternate_per_printer_without_processing_both_queues_in_a_cycle()
    {
        var calls = new List<string>();
        var mux = new InterleavedPrintSpoolCycleProcessor(Processor("standard"), Processor("notice"));
        for (var i = 0; i < 4; i++) await Run(mux, "A");
        await Run(mux, "B");
        Assert.Equal(new[] { "standard:A", "notice:A", "standard:A", "notice:A", "standard:B" }, calls);
        IPrintSpoolCycleProcessor Processor(string name) => new Fake((id, _) =>
        { calls.Add(name + ":" + id); return new(PrintPollingCycleDisposition.Processed, name); });
    }

    [Theory]
    [InlineData(PrintPollingCycleDisposition.NoWork, 2)]
    [InlineData(PrintPollingCycleDisposition.Blocked, 1)]
    [InlineData(PrintPollingCycleDisposition.Processed, 1)]
    public async Task Only_empty_first_queue_falls_back(PrintPollingCycleDisposition disposition, int expectedCalls)
    {
        var calls = 0;
        var mux = new InterleavedPrintSpoolCycleProcessor(
            new Fake((_, _) => { calls++; return new(disposition, "first"); }),
            new Fake((_, _) => { calls++; return new(PrintPollingCycleDisposition.Processed, "second"); }));
        var result = await Run(mux);
        Assert.Equal(expectedCalls, calls);
        Assert.Equal(expectedCalls == 2 ? "second" : "first", result.Detail);
        await Run(mux);
        Assert.Equal(expectedCalls + 1, calls);
    }

    [Fact]
    public async Task Failed_cycle_does_not_starve_the_other_queue()
    {
        var mux = new InterleavedPrintSpoolCycleProcessor(
            new Fake((_, _) => throw new IOException("Synthetic storage failure")),
            new Fake((_, _) => new(PrintPollingCycleDisposition.Processed, "notice")));
        await Assert.ThrowsAsync<IOException>(() => Run(mux));
        Assert.Equal("notice", (await Run(mux)).Detail);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Cancellation_stops_selection_or_fallback(bool before)
    {
        using var cancellation = new CancellationTokenSource();
        var calls = 0;
        var mux = new InterleavedPrintSpoolCycleProcessor(
            new Fake((_, _) => { calls++; cancellation.Cancel(); return new(PrintPollingCycleDisposition.NoWork); }),
            new Fake((_, _) => throw new InvalidOperationException("Fallback must not run")));
        if (before) cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => mux.ProcessNextAsync("A", "worker", TimeSpan.FromSeconds(30), cancellation.Token));
        Assert.Equal(before ? 0 : 1, calls);
    }

    private static Task<PrintPollingCycleResult> Run(IPrintSpoolCycleProcessor processor, string printer = "A") =>
        processor.ProcessNextAsync(printer, "worker", TimeSpan.FromSeconds(30), CancellationToken.None);

    private sealed class Fake(Func<string, CancellationToken, PrintPollingCycleResult> cycle) : IPrintSpoolCycleProcessor
    {
        public Task<PrintPollingCycleResult> ProcessNextAsync(string printerId, string workerId, TimeSpan leaseDuration, CancellationToken cancellationToken) =>
            Task.FromResult(cycle(printerId, cancellationToken));
    }
}
