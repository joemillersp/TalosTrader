using System.Text.Json;
using TalosTrader.Server.Models;

namespace TalosTrader.Server.Services;

/// <summary>A deterministic, local simulator. Prices are fictional fixtures, never market feeds.</summary>
public sealed class PaperTradingService : IDisposable
{
    private const int MaximumOrders = 10000;
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        UnmappedMemberHandling = System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow
    };
    private static readonly Quote[] Quotes =
    [
        CreateQuote("AAPL", "Apple", 189.84m, 187.22m, 179.2m),
        CreateQuote("MSFT", "Microsoft", 425.52m, 422.10m, 398.6m),
        CreateQuote("NVDA", "NVIDIA", 127.65m, 129.05m, 114.3m),
        CreateQuote("SPY", "S&P 500 ETF", 548.13m, 545.80m, 526.1m),
        CreateQuote("AMZN", "Amazon", 186.49m, 184.82m, 177.4m),
        CreateQuote("GOOGL", "Alphabet", 175.33m, 176.12m, 164.7m),
        CreateQuote("META", "Meta Platforms", 512.10m, 507.32m, 478.1m),
        CreateQuote("TSLA", "Tesla", 248.50m, 253.10m, 235.8m),
        CreateQuote("QQQ", "Nasdaq 100 ETF", 482.19m, 479.24m, 458.3m)
    ];
    private static readonly Dictionary<string, Quote> QuoteLookup = Quotes.ToDictionary(q => q.Symbol);
    private readonly object gate = new();
    private readonly string dataPath;
    private readonly FileStream processLock;
    private readonly TimeProvider clock;
    private PortfolioState state;

    public PaperTradingService(string dataDirectory, TimeProvider? clock = null)
    {
        this.clock = clock ?? TimeProvider.System;
        Directory.CreateDirectory(dataDirectory);
        dataPath = Path.Combine(dataDirectory, "paper-portfolio.json");
        processLock = new FileStream(Path.Combine(dataDirectory, ".portfolio.lock"),
            FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        try
        {
            if (File.Exists(dataPath)) state = Load();
            else
            {
                state = Seed();
                Save(state);
            }
        }
        catch
        {
            processLock.Dispose();
            throw;
        }
    }

    public Dashboard GetDashboard()
    {
        lock (gate) { return BuildDashboard(); }
    }

    public FilledOrder PlaceOrder(OrderRequest request)
    {
        var symbol = (request.Symbol ?? "").Trim().ToUpperInvariant();
        var side = (request.Side ?? "").Trim().ToLowerInvariant();
        ValidateTrade(symbol, side, request.Quantity);
        if (!Guid.TryParse(request.ClientOrderId, out var clientOrderId) || clientOrderId == Guid.Empty)
            throw new TradingValidationException("Provide a unique client order ID before placing an order.");

        lock (gate)
        {
            RequireSession(request.SessionId);
            var existing = state.Orders.Find(entry => entry.ClientOrderId == clientOrderId);
            if (existing is not null)
            {
                if (existing.Order.Symbol != symbol || existing.Order.Side != side
                    || existing.Order.Quantity != request.Quantity)
                    throw new TradingValidationException("This order ID has already been used for a different order.");
                return existing.Order;
            }
            if (state.Orders.Count >= MaximumOrders)
                throw new TradingValidationException("This practice session is full. Export your history and reset to continue.");

            var quote = QuoteLookup[symbol];
            var order = new FilledOrder(Guid.NewGuid().ToString("N"), symbol, side,
                request.Quantity, quote.Price, Money(quote.Price * request.Quantity), clock.GetUtcNow());
            var updated = ApplyTrade(state, order);
            updated.Orders.Add(new JournalOrder(clientOrderId, order));
            Save(updated);
            state = updated;
            return order;
        }
    }

    public Dashboard SetWatchlist(string[]? symbols, string? sessionId)
    {
        if (symbols is null || symbols.Length > Quotes.Length)
            throw new TradingValidationException("Provide a watchlist containing supported symbols.");
        var normalized = symbols.Select(symbol => (symbol ?? "").Trim().ToUpperInvariant()).ToArray();
        if (normalized.Any(symbol => !QuoteLookup.ContainsKey(symbol)))
            throw new TradingValidationException("The watchlist contains an unsupported symbol.");
        if (normalized.Distinct().Count() != normalized.Length)
            throw new TradingValidationException("A symbol can only appear once in the watchlist.");
        lock (gate)
        {
            RequireSession(sessionId);
            var updated = state with { Watchlist = normalized };
            Save(updated);
            state = updated;
            return BuildDashboard();
        }
    }

    public Dashboard Reset(string? sessionId)
    {
        lock (gate)
        {
            RequireSession(sessionId);
            var updated = Seed();
            Save(updated);
            state = updated;
            return BuildDashboard();
        }
    }

    private Dashboard BuildDashboard()
    {
        var invested = state.Holdings.Sum(h => h.Value.Quantity * QuoteLookup[h.Key].Price);
        var equity = state.Cash + invested;
        var costBasis = state.Holdings.Sum(h => h.Value.CostBasis);
        var positions = state.Holdings.OrderByDescending(h => h.Value.Quantity * QuoteLookup[h.Key].Price)
            .Select(h =>
            {
                var quote = QuoteLookup[h.Key];
                var value = Money(h.Value.Quantity * quote.Price);
                return new Position(h.Key, quote.Name, h.Value.Quantity,
                    decimal.Round(h.Value.CostBasis / h.Value.Quantity, 4), quote.Price,
                    value, value - h.Value.CostBasis, equity == 0 ? 0 : decimal.Round(value / equity * 100, 2));
            }).ToArray();
        return new Dashboard("paper", state.SessionId.ToString(), clock.GetUtcNow(),
            new PortfolioAccount("DEMO-001", "Practice portfolio", "USD", state.Cash,
                equity, invested, invested - costBasis, state.RealizedPnl),
            Quotes.Select(q => q with { History = [.. q.History] }).ToArray(), positions,
            state.Orders.Select(entry => entry.Order).Reverse().ToArray(), [.. state.Watchlist]);
    }

    private void RequireSession(string? sessionId)
    {
        if (!Guid.TryParse(sessionId, out var parsed) || parsed != state.SessionId)
            throw new StaleSessionException();
    }

    private static void ValidateTrade(string symbol, string side, int quantity)
    {
        if (!QuoteLookup.ContainsKey(symbol))
            throw new TradingValidationException("Choose a supported symbol.");
        if (side is not ("buy" or "sell"))
            throw new TradingValidationException("Choose buy or sell.");
        if (quantity is < 1 or > 10000)
            throw new TradingValidationException("Quantity must be a whole number between 1 and 10,000.");
    }

    private static PortfolioState ApplyTrade(PortfolioState current, FilledOrder order)
    {
        var holdings = new Dictionary<string, Holding>(current.Holdings);
        var holding = holdings.GetValueOrDefault(order.Symbol, new Holding(0, 0));
        var cash = current.Cash;
        var realized = current.RealizedPnl;
        if (order.Side == "buy")
        {
            if (order.Total > cash)
                throw new TradingValidationException("There is not enough practice cash for this order.");
            cash -= order.Total;
            holdings[order.Symbol] = new Holding(checked(holding.Quantity + order.Quantity),
                holding.CostBasis + order.Total);
        }
        else
        {
            if (holding.Quantity < order.Quantity)
                throw new TradingValidationException("You cannot sell more shares than you own.");
            cash += order.Total;
            var soldCost = Money(holding.CostBasis * order.Quantity / holding.Quantity);
            realized += order.Total - soldCost;
            if (holding.Quantity == order.Quantity) holdings.Remove(order.Symbol);
            else holdings[order.Symbol] = new Holding(holding.Quantity - order.Quantity,
                holding.CostBasis - soldCost);
        }
        return new PortfolioState(current.SessionId, cash, realized, holdings, [.. current.Orders], [.. current.Watchlist]);
    }

    private PortfolioState Load()
    {
        try
        {
            using var stream = File.OpenRead(dataPath);
            var document = JsonSerializer.Deserialize<PortfolioDocument>(stream, JsonOptions);
            if (document is null || document.SchemaVersion != 1 || document.SessionId == Guid.Empty || document.Orders is null
                || document.Watchlist is null || document.Orders.Count > MaximumOrders
                || document.Watchlist.Length > Quotes.Length
                || document.Watchlist.Any(symbol => symbol is null || !QuoteLookup.ContainsKey(symbol))
                || document.Watchlist.Distinct().Count() != document.Watchlist.Length)
                throw new InvalidDataException();
            var restored = Seed() with { SessionId = document.SessionId, Watchlist = document.Watchlist };
            var clientIds = new HashSet<Guid>();
            var orderIds = new HashSet<string>();
            foreach (var entry in document.Orders)
            {
                if (entry?.Order is not { } order || entry.ClientOrderId == Guid.Empty
                    || !clientIds.Add(entry.ClientOrderId) || !Guid.TryParse(order.Id, out _)
                    || !orderIds.Add(order.Id) || order.CreatedAt == default)
                    throw new InvalidDataException();
                if (order.Symbol is null || order.Side is null) throw new InvalidDataException();
                ValidateTrade(order.Symbol, order.Side, order.Quantity);
                if (order.Price != QuoteLookup[order.Symbol].Price || order.Total != Money(order.Price * order.Quantity))
                    throw new InvalidDataException();
                restored = ApplyTrade(restored, order);
                restored.Orders.Add(entry);
            }
            return restored;
        }
        catch (Exception exception) when (exception is JsonException or InvalidDataException
            or TradingValidationException or OverflowException)
        {
            throw new InvalidDataException("Practice data is invalid. Preserve the data file and restore a valid backup, or move it aside to start a new session.");
        }
    }

    private void Save(PortfolioState updated)
    {
        var temporaryPath = dataPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temporaryPath, FileMode.CreateNew,
                FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            {
                JsonSerializer.Serialize(stream, new PortfolioDocument(1, updated.SessionId, updated.Orders, updated.Watchlist), JsonOptions);
                stream.Flush(flushToDisk: true);
            }
            if (File.Exists(dataPath)) File.Move(temporaryPath, dataPath, overwrite: true);
            else File.Move(temporaryPath, dataPath);
        }
        finally
        {
            if (File.Exists(temporaryPath)) File.Delete(temporaryPath);
        }
    }

    private static PortfolioState Seed() => new(Guid.NewGuid(), 66020m, 0m, new Dictionary<string, Holding>
    {
        ["AAPL"] = new(60, 10710m),
        ["MSFT"] = new(35, 12950m),
        ["NVDA"] = new(40, 4200m),
        ["SPY"] = new(12, 6120m)
    }, [], ["AAPL", "MSFT", "NVDA", "SPY"]);

    private static Quote CreateQuote(string symbol, string name, decimal price, decimal previous, decimal start)
    {
        decimal[] variation = [0, .2m, -.1m, .4m, -.3m, .1m, -.2m, .5m, -.1m, .3m, -.1m, 0];
        var history = variation.Select((change, i) => Money(start + (price - start) * i / 11 + change)).ToArray();
        return new Quote(symbol, name, price, previous, history);
    }

    private static decimal Money(decimal value) => decimal.Round(value, 2, MidpointRounding.ToEven);
    public void Dispose() => processLock.Dispose();

    private sealed record Holding(int Quantity, decimal CostBasis);
    private sealed record JournalOrder(Guid ClientOrderId, FilledOrder Order);
    private sealed record PortfolioDocument(int SchemaVersion, Guid SessionId, List<JournalOrder> Orders, string[] Watchlist);
    private sealed record PortfolioState(Guid SessionId, decimal Cash, decimal RealizedPnl,
        Dictionary<string, Holding> Holdings, List<JournalOrder> Orders, string[] Watchlist);
}
