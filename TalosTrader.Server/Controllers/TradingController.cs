using Microsoft.AspNetCore.Mvc;
using TalosTrader.Server.Models;
using TalosTrader.Server.Services;

namespace TalosTrader.Server.Controllers;

[ApiController]
[Route("api")]
public sealed class TradingController(PaperTradingService trading) : ControllerBase
{
    [HttpGet("dashboard")]
    public ActionResult<Dashboard> GetDashboard() => trading.GetDashboard();

    [HttpPost("orders")]
    public ActionResult<FilledOrder> PlaceOrder(OrderRequest request)
    {
        try { return Ok(trading.PlaceOrder(request)); }
        catch (TradingValidationException exception) { return InvalidRequest(exception); }
        catch (StaleSessionException exception) { return StaleSession(exception); }
    }

    [HttpPut("watchlist")]
    public ActionResult<Dashboard> SetWatchlist(WatchlistRequest request)
    {
        try { return Ok(trading.SetWatchlist(request.Symbols, request.SessionId)); }
        catch (TradingValidationException exception) { return InvalidRequest(exception); }
        catch (StaleSessionException exception) { return StaleSession(exception); }
    }

    [HttpPost("reset")]
    public ActionResult<Dashboard> Reset(ResetRequest request)
    {
        try { return Ok(trading.Reset(request.SessionId)); }
        catch (StaleSessionException exception) { return StaleSession(exception); }
    }

    private ObjectResult InvalidRequest(TradingValidationException exception) => Problem(
        statusCode: StatusCodes.Status400BadRequest, title: "Unable to complete request",
        detail: exception.Message);

    private ObjectResult StaleSession(StaleSessionException exception) => Problem(
        statusCode: StatusCodes.Status409Conflict, title: "Practice session changed", detail: exception.Message);
}
