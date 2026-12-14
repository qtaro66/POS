using System.Collections.Concurrent;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Pos.Application.Security;
using Pos.Branch.Api.Ordering;
using Pos.Branch.Api.Printing;
using Pos.Branch.Api.Synchronization;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private sealed partial class Fixture
    {
        private readonly record struct EndpointShape(bool Cancellation, bool ManualDrawer, bool Permissions, bool NoticeRuntime);
        private sealed record EndpointTemplate(WebApplication Owner, Endpoint[] Endpoints);
        private static readonly ConcurrentDictionary<EndpointShape, Lazy<EndpointTemplate>> EndpointTemplates = new();

        private static EndpointTemplate CompileEndpointTemplate(EndpointShape shape)
        {
            // This host binds the real route definitions only. It never owns a test DB,
            // runtime, permission cache or PIN validator. Resolving one here is a bug.
            var builder = CreateFixtureBuilder();
            builder.Logging.ClearProviders();
            builder.Services.AddSingleton<BranchOrderingRuntime>(_ => throw TemplateServiceResolution());
            builder.Services.AddSingleton<BranchEmployeePinAuthenticationService>(_ => throw TemplateServiceResolution());
            if (shape.Permissions) builder.Services.AddSingleton<BranchEmployeePermissionCache>(_ => throw TemplateServiceResolution());
            if (shape.NoticeRuntime) builder.Services.AddSingleton<TransferNoticeRuntimeState>(_ => throw TemplateServiceResolution());
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["BranchOrdering:Enabled"] = "true",
                ["BranchOrdering:EnableCashSaleTest"] = "true",
                ["BranchOrdering:EnableCancellationConfirmation"] = shape.Cancellation.ToString(),
                ["BranchOrdering:EnableMobileCancellationRequests"] = shape.Cancellation.ToString(),
                ["BranchOrdering:EnableManualDrawerQueue"] = shape.ManualDrawer.ToString()
            }).Build();
            var app = builder.Build();
            try
            {
                app.MapBranchOrderingIfEnabled(configuration);
                // Captured configuration handlers/filters must stay private; review this
                // exclusion and the shape key whenever route bindings gain mutable state.
                var endpoints = ((IEndpointRouteBuilder)app).DataSources.SelectMany(source => source.Endpoints)
                    .Where(endpoint => endpoint.Metadata.GetMetadata<IEndpointNameMetadata>()?.EndpointName != QueueDrawer).ToArray();
                // Retain framework binding infrastructure for the process lifetime;
                // never dispose a provider still referenced by compiled delegates.
                return new(app, endpoints);
            }
            catch { app.DisposeAsync().AsTask().GetAwaiter().GetResult(); throw; }
        }

        private static InvalidOperationException TemplateServiceResolution() =>
            new("Endpoint templates must resolve business services from the current request, never the template host.");

        private static WebApplicationBuilder CreateFixtureBuilder()
        {
            // In-process requests need real routing/DI, not ambient JSON files,
            // file watchers, development secrets, logging sinks or a listening server.
            var builder = WebApplication.CreateEmptyBuilder(new WebApplicationOptions
            {
                ApplicationName = typeof(BranchOrderingHttpApiTests).Assembly.GetName().Name,
                EnvironmentName = "Test",
                ContentRootPath = AppContext.BaseDirectory
            });
            builder.WebHost.UseKestrelCore();
            builder.Services.AddRouting();
            return builder;
        }
    }
}
