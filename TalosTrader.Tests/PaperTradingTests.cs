using System.Text.Json.Nodes;
using TalosTrader.Server.Models;
using TalosTrader.Server.Services;
using Xunit;

namespace TalosTrader.Tests;

public sealed class PaperTradingTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(), "talos-tests-" + Guid.NewGuid());

    [Fact]
    public void BuyAndSellPreserveEquityAndAccountForCostBasis()
    {
        using var service = new PaperTradingService(directory);
        var initial = service.GetDashboard();
        var buy = service.PlaceOrder(Order(service, "AAPL", "buy", 10));
        var bought = service.GetDashboard();
        Assert.Equal(initial.Account.Cash - 1898.40m, bought.Account.Cash);
        Assert.Equal(initial.Account.Equity, bought.Account.Equity);
        Assert.Equal(70, bought.Positions.Single(p => p.Symbol == "AAPL").Quantity);
        Assert.Equal(1898.40m, buy.Total);

        service.PlaceOrder(Order(service, "AAPL", "sell", 70));
        var sold = service.GetDashboard();
        Assert.DoesNotContain(sold.Positions, p => p.Symbol == "AAPL");
        Assert.Equal(680.40m, sold.Account.RealizedPnl);
        Assert.Equal(initial.Account.Equity, sold.Account.Equity);
    }

    [Theory]
    [InlineData("AAPL", "buy", 0)]
    [InlineData("AAPL", "buy", -1)]
    [InlineData("AAPL", "buy", 10001)]
    [InlineData("UNKNOWN", "buy", 1)]
    [InlineData("AAPL", "short", 1)]
    [InlineData("AAPL", "buy", 10000)]
    [InlineData("AAPL", "sell", 61)]
    [InlineData("AMZN", "sell", 1)]
    public void InvalidOrdersLeavePortfolioUntouched(string symbol, string side, int quantity)
    {
        using var service = new PaperTradingService(directory);
        var initial = service.GetDashboard().Account;
        Assert.Throws<TradingValidationException>(() => service.PlaceOrder(Order(service, symbol, side, quantity)));
        Assert.Equal(initial, service.GetDashboard().Account);
        Assert.Empty(service.GetDashboard().Orders);
    }

    [Fact]
    public void DuplicateRetriesExecuteExactlyOnceAndRejectReusedKeys()
    {
        using var service = new PaperTradingService(directory);
        var request = Order(service, " aapl ", "BUY", 1);
        var first = service.PlaceOrder(request);
        var second = service.PlaceOrder(request);
        Assert.Equal(first, second);
        Assert.Single(service.GetDashboard().Orders);
        Assert.Throws<TradingValidationException>(() => service.PlaceOrder(request with { Quantity = 2 }));
        Assert.Single(service.GetDashboard().Orders);
    }

    [Fact]
    public async Task ConcurrentRetriesDoNotDoubleExecute()
    {
        using var service = new PaperTradingService(directory);
        var request = Order(service, "NVDA", "buy", 1);
        var results = await Task.WhenAll(Enumerable.Range(0, 20)
            .Select(_ => Task.Run(() => service.PlaceOrder(request))));
        Assert.Single(results.Select(r => r.Id).Distinct());
        Assert.Single(service.GetDashboard().Orders);
        Assert.Equal(41, service.GetDashboard().Positions.Single(p => p.Symbol == "NVDA").Quantity);
    }

    [Fact]
    public async Task ConcurrentSpendingCannotOverdrawCash()
    {
        using var service = new PaperTradingService(directory);
        var attempts = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => Task.Run(() =>
        {
            try { service.PlaceOrder(Order(service, "MSFT", "buy", 100)); return true; }
            catch (TradingValidationException) { return false; }
        })));
        Assert.Single(attempts, success => success);
        Assert.Equal(23468m, service.GetDashboard().Account.Cash);
    }

    [Fact]
    public void LedgerAndWatchlistSurviveRestartAndRetriesRemainIdempotent()
    {
        OrderRequest request;
        PortfolioAccount account;
        FilledOrder order;
        using (var service = new PaperTradingService(directory))
        {
            request = Order(service, "GOOGL", "buy", 7);
            order = service.PlaceOrder(request);
            service.PlaceOrder(Order(service, "AAPL", "sell", 13));
            service.SetWatchlist(["GOOGL", "AMZN"], service.GetDashboard().SessionId);
            account = service.GetDashboard().Account;
        }
        using var restored = new PaperTradingService(directory);
        Assert.Equal(account, restored.GetDashboard().Account);
        Assert.Equal(new[] { "GOOGL", "AMZN" }, restored.GetDashboard().Watchlist);
        Assert.Equal(order, restored.PlaceOrder(request));
        Assert.Equal(2, restored.GetDashboard().Orders.Length);
    }

    [Fact]
    public void PartialSalesKeepCentAccurateCostBasis()
    {
        using var service = new PaperTradingService(directory);
        service.PlaceOrder(Order(service, "AMZN", "buy", 3));
        service.PlaceOrder(Order(service, "AMZN", "sell", 1));
        service.PlaceOrder(Order(service, "AMZN", "sell", 1));
        service.PlaceOrder(Order(service, "AMZN", "sell", 1));
        var dashboard = service.GetDashboard();
        Assert.Equal(66020m, dashboard.Account.Cash);
        Assert.Equal(0m, dashboard.Account.RealizedPnl);
        Assert.DoesNotContain(dashboard.Positions, p => p.Symbol == "AMZN");
    }

    [Fact]
    public void FailedWriteDoesNotChangeInMemoryState()
    {
        using var service = new PaperTradingService(directory);
        var initial = service.GetDashboard().Account;
        File.Delete(Path.Combine(directory, "paper-portfolio.json"));
        Directory.CreateDirectory(Path.Combine(directory, "paper-portfolio.json"));
        Assert.ThrowsAny<IOException>(() => service.PlaceOrder(Order(service, "AAPL", "buy", 1)));
        Assert.Equal(initial, service.GetDashboard().Account);
        Assert.Empty(service.GetDashboard().Orders);
        Assert.Empty(Directory.GetFiles(directory, "*.tmp"));
    }

    [Fact]
    public void InvalidPersistedDataIsPreservedAndRejected()
    {
        using (var service = new PaperTradingService(directory)) service.PlaceOrder(Order(service, "AAPL", "buy", 1));
        var path = Path.Combine(directory, "paper-portfolio.json");
        var document = JsonNode.Parse(File.ReadAllText(path))!;
        document["orders"]![0]!["order"]!["total"] = -10;
        var corrupted = document.ToJsonString();
        File.WriteAllText(path, corrupted);
        Assert.Throws<InvalidDataException>(() => new PaperTradingService(directory));
        Assert.Equal(corrupted, File.ReadAllText(path));
    }

    [Fact]
    public void OnlyOneServiceCanOwnADataDirectory()
    {
        using var service = new PaperTradingService(directory);
        Assert.Throws<IOException>(() => new PaperTradingService(directory));
    }

    [Fact]
    public void ResetRestoresSeedDataAndPersistsIt()
    {
        using (var service = new PaperTradingService(directory))
        {
            var initial = service.GetDashboard().Account;
            service.PlaceOrder(Order(service, "AAPL", "buy", 1));
            service.SetWatchlist([], service.GetDashboard().SessionId);
            var reset = service.Reset(service.GetDashboard().SessionId);
            Assert.Equal(initial, reset.Account);
            Assert.Empty(reset.Orders);
            Assert.Equal(4, reset.Watchlist.Length);
        }
        using var restored = new PaperTradingService(directory);
        Assert.Empty(restored.GetDashboard().Orders);
        Assert.Equal(66020m, restored.GetDashboard().Account.Cash);
    }

    [Fact]
    public void WatchlistRejectsInvalidSymbolsAndDuplicates()
    {
        using var service = new PaperTradingService(directory);
        Assert.Throws<TradingValidationException>(() => service.SetWatchlist(["UNKNOWN"], service.GetDashboard().SessionId));
        Assert.Throws<TradingValidationException>(() => service.SetWatchlist(["aapl", "AAPL"], service.GetDashboard().SessionId));
        Assert.Throws<TradingValidationException>(() => service.SetWatchlist(null, service.GetDashboard().SessionId));
        Assert.Equal(4, service.GetDashboard().Watchlist.Length);
        Assert.Empty(service.SetWatchlist([], service.GetDashboard().SessionId).Watchlist);
    }

    [Fact]
    public void ResetRejectsStaleOrdersAndOtherMutationsAcrossRestart()
    {
        OrderRequest oldRequest;
        string newSession;
        using (var service = new PaperTradingService(directory))
        {
            oldRequest = Order(service, "AAPL", "buy", 1);
            service.PlaceOrder(oldRequest);
            var reset = service.Reset(oldRequest.SessionId);
            newSession = reset.SessionId;
            Assert.NotEqual(oldRequest.SessionId, newSession);
            Assert.Throws<StaleSessionException>(() => service.PlaceOrder(oldRequest));
            Assert.Throws<StaleSessionException>(() => service.PlaceOrder(oldRequest with { ClientOrderId = Guid.NewGuid().ToString() }));
            Assert.Throws<StaleSessionException>(() => service.SetWatchlist([], oldRequest.SessionId));
            Assert.Throws<StaleSessionException>(() => service.Reset(oldRequest.SessionId));
            Assert.Empty(service.GetDashboard().Orders);
        }
        using var restored = new PaperTradingService(directory);
        Assert.Equal(newSession, restored.GetDashboard().SessionId);
        Assert.Throws<StaleSessionException>(() => restored.PlaceOrder(oldRequest));
        Assert.Empty(restored.GetDashboard().Orders);
        restored.PlaceOrder(oldRequest with { SessionId = newSession });
        Assert.Single(restored.GetDashboard().Orders);
    }

    [Fact]
    public void FreshSessionSurvivesRestartBeforeAnyTrades()
    {
        string session;
        using (var service = new PaperTradingService(directory)) session = service.GetDashboard().SessionId;
        using var restored = new PaperTradingService(directory);
        Assert.Equal(session, restored.GetDashboard().SessionId);
        Assert.Empty(restored.GetDashboard().Orders);
    }

    private static OrderRequest Order(PaperTradingService service, string symbol, string side, int quantity) =>
        new(symbol, side, quantity, Guid.NewGuid().ToString(), service.GetDashboard().SessionId);

    public void Dispose()
    {
        // This directory is generated by this fixture beneath the system temporary folder.
        if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
    }
}

