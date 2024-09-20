using System.Net;
using TalosTrader.Server.Services;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls(builder.Configuration["urls"] ?? "http://127.0.0.1:5151");
builder.Services.AddProblemDetails();
builder.Services.AddControllers();
builder.Services.AddSingleton(_ => new PaperTradingService(
    builder.Configuration["PaperTrading:DataDirectory"]
    ?? Path.Combine(builder.Environment.ContentRootPath, "App_Data")));

var app = builder.Build();

// This is a single-user local simulator. Never expose it on a public interface.
app.Use(async (context, next) =>
{
    var host = context.Request.Host.Host;
    var localHost = host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
        || IPAddress.TryParse(host, out var address) && IPAddress.IsLoopback(address);
    var remote = context.Connection.RemoteIpAddress;
    if (!localHost || remote is not null && !IPAddress.IsLoopback(remote))
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return;
    }

    context.Response.Headers.CacheControl = "no-store";
    context.Response.Headers.XContentTypeOptions = "nosniff";
    context.Response.Headers.XFrameOptions = "DENY";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";
    context.Response.Headers.ContentSecurityPolicy = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

    if (!HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method))
    {
        var origin = context.Request.Headers.Origin.ToString();
        var expected = $"{context.Request.Scheme}://{context.Request.Host}";
        var developmentOrigin = app.Environment.IsDevelopment()
            && (origin == "http://localhost:5173" || origin == "http://127.0.0.1:5173");
        if (origin.Length > 0 && origin != expected && !developmentOrigin
            || context.Request.Headers["Sec-Fetch-Site"] == "cross-site")
        {
            await Results.Problem(statusCode: 403, title: "Request rejected",
                detail: "Open TalosTrader locally to change the practice portfolio.").ExecuteAsync(context);
            return;
        }
        if (!context.Request.HasJsonContentType())
        {
            await Results.Problem(statusCode: 415, title: "JSON required",
                detail: "Send application/json for requests that change the portfolio.").ExecuteAsync(context);
            return;
        }
    }
    await next(context);
});

app.UseExceptionHandler(errorApp => errorApp.Run(context => Results.Problem(
    statusCode: 500, title: "Practice service unavailable",
    detail: "The practice portfolio could not be loaded or saved. Check local storage and try again.")
    .ExecuteAsync(context)));
app.UseDefaultFiles();
app.UseStaticFiles();
app.MapControllers();
app.MapGet("/api/health", (PaperTradingService _) => new { status = "ok", mode = "paper" });
app.MapFallback("/api/{**path}", () => Results.Problem(statusCode: 404,
    title: "Endpoint not found", detail: "The requested API endpoint does not exist."));
app.MapFallbackToFile("index.html");
app.Run();

public partial class Program;
