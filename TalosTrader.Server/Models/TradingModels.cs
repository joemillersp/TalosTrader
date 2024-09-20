namespace TalosTrader.Server.Models;

public sealed record Quote(string Symbol, string Name, decimal Price,
    decimal PreviousClose, decimal[] History);

public sealed record PortfolioAccount(string Id, string Name, string Currency, decimal Cash,
    decimal Equity, decimal Invested, decimal UnrealizedPnl, decimal RealizedPnl);

public sealed record Position(string Symbol, string Name, int Quantity, decimal AverageCost,
    decimal Price, decimal MarketValue, decimal UnrealizedPnl, decimal Allocation);

public sealed record FilledOrder(string Id, string Symbol, string Side, int Quantity,
    decimal Price, decimal Total, DateTimeOffset CreatedAt);

public sealed record Dashboard(string Mode, string SessionId, DateTimeOffset AsOf, PortfolioAccount Account,
    Quote[] Quotes, Position[] Positions, FilledOrder[] Orders, string[] Watchlist);

public sealed record OrderRequest(string? Symbol, string? Side, int Quantity, string? ClientOrderId, string? SessionId);
public sealed record WatchlistRequest(string[]? Symbols, string? SessionId);
public sealed record ResetRequest(string? SessionId);

public sealed class TradingValidationException(string message) : Exception(message);
public sealed class StaleSessionException() : Exception("Refresh the portfolio before making changes to the current practice session.");
