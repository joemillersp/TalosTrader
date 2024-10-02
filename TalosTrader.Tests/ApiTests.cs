using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TalosTrader.Server.Models;
using TalosTrader.Server.Services;
using Xunit;

namespace TalosTrader.Tests;

public sealed class ApiTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(), "talos-api-" + Guid.NewGuid());
    private readonly WebApplicationFactory<Program> application;

    public ApiTests()
    {
        application = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<PaperTradingService>();
                services.AddSingleton(_ => new PaperTradingService(directory));
            });
        });
    }

    [Fact]
    public async Task DashboardContainsOnlySyntheticPortfolioAndSecurityHeaders()
    {
        using var client = application.CreateClient();
        var response = await client.GetAsync("/api/dashboard");
        response.EnsureSuccessStatusCode();
        var dashboard = await response.Content.ReadFromJsonAsync<Dashboard>();
        Assert.Equal("paper", dashboard!.Mode);
        Assert.Equal("DEMO-001", dashboard.Account.Id);
        Assert.Equal(9, dashboard.Quotes.Length);
        Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
        Assert.Contains("frame-ancestors 'none'", response.Headers.GetValues("Content-Security-Policy").Single());
    }

    [Fact]
    public async Task OrderEndpointPersistsAndReturnsValidationProblems()
    {
        using var client = application.CreateClient();
        var dashboard = await client.GetFromJsonAsync<Dashboard>("/api/dashboard");
        var request = new OrderRequest("AAPL", "buy", 2, Guid.NewGuid().ToString(), dashboard!.SessionId);
        var first = await client.PostAsJsonAsync("/api/orders", request);
        var duplicate = await client.PostAsJsonAsync("/api/orders", request);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(await first.Content.ReadAsStringAsync(), await duplicate.Content.ReadAsStringAsync());
        var invalid = await client.PostAsJsonAsync("/api/orders", request with { Quantity = 0 });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        Assert.Equal("application/problem+json", invalid.Content.Headers.ContentType!.MediaType);
    }

    [Theory]
    [InlineData("{\"symbol\":\"AAPL\",\"side\":\"buy\",\"quantity\":1.5,\"clientOrderId\":\"a\"}")]
    [InlineData("{broken")]
    [InlineData("null")]
    public async Task MalformedRequestsAreRejected(string json)
    {
        using var client = application.CreateClient();
        var response = await client.PostAsync("/api/orders", new StringContent(json, Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task CrossOriginRequestsAndNonJsonMutationsAreRejected()
    {
        using var client = application.CreateClient();
        client.DefaultRequestHeaders.Add("Origin", "https://untrusted.example");
        var rejected = await client.PostAsJsonAsync("/api/reset", new { });
        Assert.Equal(HttpStatusCode.Forbidden, rejected.StatusCode);
        client.DefaultRequestHeaders.Remove("Origin");
        var text = await client.PostAsync("/api/reset", new StringContent("{}"));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, text.StatusCode);
        var form = await client.PostAsync("/api/reset", new FormUrlEncodedContent([]));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, form.StatusCode);
    }

    [Fact]
    public async Task UntrustedHostIsRejected()
    {
        using var client = application.CreateClient();
        client.DefaultRequestHeaders.Host = "untrusted.example";
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/dashboard")).StatusCode);
    }

    [Fact]
    public async Task MissingApiReturnsJson404InsteadOfFrontendHtml()
    {
        using var client = application.CreateClient();
        var response = await client.GetAsync("/api/missing");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType!.MediaType);
    }

    [Fact]
    public async Task ResetRotatesSessionAndRejectsStaleWrites()
    {
        using var client = application.CreateClient();
        var initial = (await client.GetFromJsonAsync<Dashboard>("/api/dashboard"))!;
        var reset = await client.PostAsJsonAsync("/api/reset", new ResetRequest(initial.SessionId));
        reset.EnsureSuccessStatusCode();
        var updated = (await reset.Content.ReadFromJsonAsync<Dashboard>())!;
        Assert.NotEqual(initial.SessionId, updated.SessionId);
        var order = new OrderRequest("AAPL", "buy", 1, Guid.NewGuid().ToString(), initial.SessionId);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync("/api/orders", order)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PutAsJsonAsync("/api/watchlist",
            new WatchlistRequest([], initial.SessionId))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync("/api/reset",
            new ResetRequest(initial.SessionId))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync("/api/reset", new { })).StatusCode);
    }

    [Fact]
    public async Task UnexpectedFailuresDoNotExposeExceptionDetailsInDevelopment()
    {
        using var broken = application.WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<PaperTradingService>();
                services.AddSingleton<PaperTradingService>(_ => throw new IOException("PRIVATE_EXCEPTION_DETAIL"));
            });
        });
        using var client = broken.CreateClient();
        var response = await client.GetAsync("/api/dashboard");
        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("PRIVATE_EXCEPTION_DETAIL", body);
        Assert.DoesNotContain("stackTrace", body);
        Assert.Contains("Practice service unavailable", body);
    }

    public void Dispose()
    {
        application.Dispose();
        if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
    }
}
