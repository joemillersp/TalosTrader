import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, request } from "./api";
import { exportCsv, money, percent, signedMoney } from "./format";
import { forgetOrder, recoverOrder, rememberOrder } from "./orderRecovery";
import type { Dashboard, Order, OrderRequest, Quote } from "./types";
import "./App.css";

function Icon({
  name,
  size = 18,
}: {
  name: "grid" | "chart" | "arrow" | "refresh" | "download" | "reset" | "check";
  size?: number;
}) {
  const paths = {
    grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    chart: "M3 3v18h18 M7 15l4-5 4 3 6-8",
    arrow: "M5 12h14 M13 6l6 6-6 6",
    refresh:
      "M20 7v5h-5 M4 17v-5h5 M5.3 7a8 8 0 0113.4-1L20 8 M4 16l1.3 2a8 8 0 0013.4-1",
    download: "M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5",
    reset: "M3 3v6h6 M3 9a9 9 0 111 9",
    check: "M5 12l4 4L19 6",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function PriceChart({ quote }: { quote: Quote }) {
  const series =
    quote.history.length > 1 ? quote.history : [quote.price, quote.price];
  const low = Math.min(...series);
  const high = Math.max(...series);
  const range = Math.max(high - low, high * 0.01, 1);
  const points = series.map(
    (value, index) =>
      `${16 + (index / (series.length - 1)) * 648},${158 - ((value - low) / range) * 126}`,
  );
  const line = points.join(" ");
  return (
    <div className="chart-wrap">
      <div className="chart-scale">
        <span>{money(high)}</span>
        <span>{money(low)}</span>
      </div>
      <svg
        className="price-chart"
        viewBox="0 0 680 186"
        role="img"
        aria-label={`${quote.symbol} synthetic price illustration, ranging from ${money(low)} to ${money(high)}. This is not historical market data.`}
      >
        <defs>
          <linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6de6c4" stopOpacity=".22" />
            <stop offset="100%" stopColor="#6de6c4" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[32, 74, 116, 158].map((y) => (
          <line
            key={y}
            x1="16"
            y1={y}
            x2="664"
            y2={y}
            stroke="#263340"
            strokeDasharray="3 6"
          />
        ))}
        <polygon points={`16,178 ${line} 664,178`} fill="url(#chart-fill)" />
        <polyline
          points={line}
          fill="none"
          stroke="#6de6c4"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle
          cx="664"
          cy={158 - ((series[series.length - 1] - low) / range) * 126}
          r="4"
          fill="#6de6c4"
        />
      </svg>
      <div className="chart-axis">
        <span>Sample 01</span>
        <span>Illustrative price series</span>
        <span>Sample {String(series.length).padStart(2, "0")}</span>
      </div>
    </div>
  );
}

function App() {
  const [recovery] = useState(recoverOrder);
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeTab, setActiveTab] = useState<"overview" | "activity">(
    "overview",
  );
  const [selected, setSelected] = useState(recovery.order?.symbol ?? "");
  const [side, setSide] = useState<"buy" | "sell">(
    recovery.order?.side ?? "buy",
  );
  const [quantity, setQuantity] = useState(
    String(recovery.order?.quantity ?? 1),
  );
  const [pendingOrder, setPendingOrder] = useState<OrderRequest | null>(
    recovery.order,
  );
  const [uncertainOrder, setUncertainOrder] = useState(!!recovery.order);
  const [recoveryBlocked, setRecoveryBlocked] = useState(
    !!recovery.error && !recovery.order,
  );
  const [busy, setBusy] = useState(false);
  const [ticketError, setTicketError] = useState(recovery.error);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const requestVersion = useRef(0);
  const mutationLock = useRef(false);
  const ticketRef = useRef<HTMLDivElement>(null);
  const resetDialogRef = useRef<HTMLDialogElement>(null);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setError("");
    try {
      const next = await request<Dashboard>("/api/dashboard");
      if (version !== requestVersion.current) return;
      setData(next);
      setSelected((current) =>
        next.quotes.some((q) => q.symbol === current)
          ? current
          : (next.quotes[0]?.symbol ?? ""),
      );
    } catch (failure) {
      if (version === requestVersion.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Could not load your portfolio.",
        );
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const versionRef = requestVersion;
    void refresh();
    return () => {
      versionRef.current++;
    };
  }, [refresh]);
  useEffect(() => {
    if (!data || !pendingOrder || data.sessionId === pendingOrder.sessionId)
      return;
    try {
      forgetOrder();
      setPendingOrder(null);
      setUncertainOrder(false);
      setTicketError(
        "The practice account was reset. The previous order belongs to the old session and cannot be submitted again.",
      );
    } catch {
      setTicketError(
        "The practice session changed, but the browser could not clear the old order recovery record. Enable session storage and refresh.",
      );
    }
  }, [data, pendingOrder]);
  useEffect(() => {
    if (resetConfirm) resetDialogRef.current?.showModal();
    else resetDialogRef.current?.close();
  }, [resetConfirm]);

  const quote = data?.quotes.find((item) => item.symbol === selected);
  const position = data?.positions.find((item) => item.symbol === selected);
  const count = Number(quantity);
  const totalCents = count * Math.round((quote?.price ?? 0) * 100);
  const total = totalCents / 100;
  const quantityValid =
    /^\d+$/.test(quantity) &&
    Number.isSafeInteger(count) &&
    count > 0 &&
    count <= 10000;
  const enough =
    side === "buy"
      ? totalCents <= Math.round((data?.account.cash ?? 0) * 100)
      : count <= (position?.quantity ?? 0);
  const change =
    quote && quote.previousClose > 0
      ? (quote.price / quote.previousClose - 1) * 100
      : 0;
  const filteredOrders =
    data?.orders.filter(
      (order) =>
        (filter === "all" || order.side === filter) &&
        order.symbol.toLowerCase().includes(search.toLowerCase().trim()),
    ) ?? [];

  function chooseSymbol(symbol: string) {
    if (pendingOrder || busy) return;
    setSelected(symbol);
    setTicketError("");
  }

  function reviewOrder(event: FormEvent) {
    event.preventDefault();
    setTicketError("");
    setNotice("");
    if (recoveryBlocked) {
      setTicketError(
        "Resolve the saved order recovery problem before placing a new trade. Reset the practice account to start fresh.",
      );
      return;
    }
    if (!data || !quote || !quantityValid) {
      setTicketError("Enter a whole number of shares between 1 and 10,000.");
      return;
    }
    if (!enough) {
      setTicketError(
        side === "buy"
          ? "There is not enough available cash for this order."
          : "You cannot sell more shares than you hold.",
      );
      return;
    }
    setPendingOrder({
      symbol: quote.symbol,
      side,
      quantity: count,
      clientOrderId: crypto.randomUUID(),
      sessionId: data.sessionId,
    });
    setUncertainOrder(false);
  }

  async function placeOrder() {
    if (!pendingOrder || mutationLock.current) return;
    try {
      rememberOrder(pendingOrder);
    } catch {
      setTicketError(
        "Your browser cannot save the order recovery record. Enable session storage before submitting. No order was sent.",
      );
      return;
    }
    mutationLock.current = true;
    setBusy(true);
    setTicketError("");
    try {
      const result = await request<Order>("/api/orders", pendingOrder);
      try {
        forgetOrder();
      } catch {
        setUncertainOrder(true);
        setTicketError(
          "The order was confirmed, but the browser could not clear its recovery record. Enable session storage, then retry the same order to clear it safely.",
        );
        await refresh();
        return;
      }
      setPendingOrder(null);
      setUncertainOrder(false);
      setQuantity("1");
      setNotice(
        `${result.side === "buy" ? "Bought" : "Sold"} ${result.quantity} ${result.symbol} for ${money(result.total)} in your practice portfolio.`,
      );
      await refresh();
    } catch (failure) {
      const definitive =
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < 500 &&
        failure.status !== 408;
      setUncertainOrder(!definitive);
      setTicketError(
        `${failure instanceof Error ? failure.message : "The order could not be submitted."}${definitive ? "" : " The result is unconfirmed. Retry this same order to safely check or complete it."}`,
      );
      if (definitive) {
        try {
          forgetOrder();
          setPendingOrder(null);
        } catch {
          setUncertainOrder(true);
          setTicketError(
            "The order was rejected, but the recovery record could not be cleared. Enable session storage and retry this same order.",
          );
        }
      }
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  async function toggleWatch(symbol: string) {
    if (!data || mutationLock.current || pendingOrder) return;
    mutationLock.current = true;
    setBusy(true);
    setError("");
    const symbols = data.watchlist.includes(symbol)
      ? data.watchlist.filter((item) => item !== symbol)
      : [...data.watchlist, symbol];
    try {
      await request<unknown>(
        "/api/watchlist",
        { symbols, sessionId: data.sessionId },
        "PUT",
      );
      await refresh();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not update the watchlist.",
      );
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  async function resetPortfolio() {
    if (!data || mutationLock.current || pendingOrder) return;
    mutationLock.current = true;
    setBusy(true);
    setError("");
    try {
      await request<unknown>("/api/reset", { sessionId: data.sessionId });
      try {
        forgetOrder();
        setRecoveryBlocked(false);
      } catch {
        setRecoveryBlocked(true);
      }
      setResetConfirm(false);
      setTicketError("");
      setNotice(
        "Your practice portfolio has been reset. Positions, cash, watchlist, and trade history are back to their starting values.",
      );
      await refresh();
    } catch (failure) {
      setResetConfirm(false);
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not reset the portfolio.",
      );
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }

  function exportOrders() {
    exportCsv(
      [
        [
          "Order ID",
          "Executed at (UTC)",
          "Symbol",
          "Side",
          "Shares",
          "Price (USD)",
          "Total (USD)",
        ],
        ...filteredOrders.map((order) => [
          order.id,
          order.createdAt,
          order.symbol,
          order.side,
          order.quantity,
          order.price,
          order.total,
        ]),
      ],
      "talos-paper-trades.csv",
    );
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to portfolio
      </a>
      <aside className="sidebar">
        <a
          href="#main-content"
          className="brand"
          aria-label="Talos Trader home"
        >
          <span className="brand-symbol">
            T<span />
          </span>
          <span>
            TALOS<span className="brand-sub">TRADER</span>
          </span>
        </a>
        <div className="workspace-label">WORKSPACE</div>
        <nav aria-label="Workspace navigation">
          <button
            className={`nav-item ${activeTab === "overview" ? "active" : ""}`}
            onClick={() => setActiveTab("overview")}
            aria-current={activeTab === "overview" ? "page" : undefined}
          >
            <Icon name="grid" /> Overview <span className="nav-dot" />
          </button>
          <button
            className={`nav-item ${activeTab === "activity" ? "active" : ""}`}
            onClick={() => setActiveTab("activity")}
            aria-label="Trade activity"
            aria-current={activeTab === "activity" ? "page" : undefined}
          >
            <Icon name="chart" /> Trade activity{" "}
            {data && data.orders.length > 0 && (
              <span className="nav-count">{data.orders.length}</span>
            )}
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="practice-card">
            <span className="small-label">YOUR SPACE TO PRACTICE</span>
            <p>
              Build conviction.
              <br />
              Without the risk.
            </p>
            <span className="muted">Simulated funds. Real learning.</span>
          </div>
          <div className="account-chip">
            <span className="account-avatar">P</span>
            <div>
              Practice portfolio<span>Local paper account</span>
            </div>
            <span className="status-dot" />
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <span>/</span>{" "}
            <strong>
              {activeTab === "overview" ? "Overview" : "Trade activity"}
            </strong>
          </div>
          <div className="paper-pill">
            <span className="status-dot" /> PAPER TRADING
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                A LITTLE PRACTICE. A CLEARER PICTURE.
              </div>
              <h1>
                {activeTab === "overview"
                  ? "Portfolio overview"
                  : "Trade activity"}
              </h1>
              <p>
                {activeTab === "overview"
                  ? "Your positions, your next move."
                  : "Every practice trade, all in one place."}
              </p>
            </div>
            <button
              className="button secondary refresh-button"
              aria-label="Refresh"
              onClick={() => void refresh()}
              disabled={loading || busy}
            >
              <Icon name="refresh" />
              <span>{loading ? "Refreshing…" : "Refresh"}</span>
            </button>
          </div>
          <div className="demo-banner">
            <span className="demo-label">SANDBOX</span>
            <p>
              All prices and funds are simulated. Orders fill at fixed sample
              prices. No brokerage connection.
            </p>
          </div>
          {error && (
            <div className="alert error" role="alert">
              <span>
                {error}
                {data ? " Displayed balances may be out of date." : ""}
              </span>
              <button onClick={() => void refresh()} disabled={loading || busy}>
                Try again
              </button>
            </div>
          )}
          {notice && (
            <div className="alert success" role="status">
              <Icon name="check" />
              <span>{notice}</span>
              <button
                onClick={() => setNotice("")}
                aria-label="Dismiss notification"
              >
                ×
              </button>
            </div>
          )}
          {!data && (
            <section className="panel initial-state" aria-busy={loading}>
              <span className="large-mark">T</span>
              <h2>
                {loading
                  ? "Preparing your workspace"
                  : "Your workspace is offline"}
              </h2>
              <p>
                {loading
                  ? "Loading your practice portfolio…"
                  : "Start the TalosTrader server, then try again."}
              </p>
            </section>
          )}

          {data && (
            <>
              <section className="metrics-grid" aria-label="Portfolio balances">
                <div className="metric-card primary-metric">
                  <span className="small-label">
                    TOTAL EQUITY <span>USD</span>
                  </span>
                  <strong>{money(data.account.equity)}</strong>
                  <span className="metric-detail">
                    Cash + current position value
                  </span>
                </div>
                <div className="metric-card">
                  <span className="small-label">
                    AVAILABLE CASH <span className="metric-icon">↗</span>
                  </span>
                  <strong>{money(data.account.cash)}</strong>
                  <span className="metric-detail">
                    Ready for your next move
                  </span>
                </div>
                <div className="metric-card">
                  <span className="small-label">
                    UNREALIZED P&L <span className="metric-icon">⌁</span>
                  </span>
                  <strong
                    className={
                      data.account.unrealizedPnl >= 0 ? "positive" : "negative"
                    }
                  >
                    {signedMoney(data.account.unrealizedPnl)}
                  </strong>
                  <span className="metric-detail">
                    Across {data.positions.length} open positions
                  </span>
                </div>
                <div className="metric-card">
                  <span className="small-label">
                    REALIZED P&L <span className="metric-icon">✓</span>
                  </span>
                  <strong
                    className={
                      data.account.realizedPnl >= 0 ? "positive" : "negative"
                    }
                  >
                    {signedMoney(data.account.realizedPnl)}
                  </strong>
                  <span className="metric-detail">From completed sales</span>
                </div>
              </section>

              {activeTab === "overview" ? (
                <div className="trading-layout">
                  <div className="main-column">
                    <section
                      className="panel market-panel"
                      aria-labelledby="market-title"
                    >
                      <div className="panel-heading">
                        <h2 id="market-title">Market snapshot</h2>
                        <span className="subtle-badge">SYNTHETIC DATA</span>
                      </div>
                      {quote ? (
                        <>
                          <div className="quote-heading">
                            <div className="symbol-line">
                              <span className="ticker-icon">
                                {quote.symbol.slice(0, 1)}
                              </span>
                              <div>
                                <h3>{quote.symbol}</h3>
                                <span>{quote.name}</span>
                              </div>
                            </div>
                            <div className="quote-price">
                              <strong>{money(quote.price)}</strong>
                              <span
                                className={
                                  change >= 0 ? "positive" : "negative"
                                }
                              >
                                {percent(change)}{" "}
                                <span className="muted">vs. sample close</span>
                              </span>
                            </div>
                          </div>
                          <PriceChart quote={quote} />
                        </>
                      ) : (
                        <p className="empty-state">
                          No sample quotes are available.
                        </p>
                      )}
                      <div className="market-strip">
                        {data.quotes.map((item) => (
                          <button
                            key={item.symbol}
                            className={`market-chip ${selected === item.symbol ? "selected" : ""}`}
                            onClick={() => chooseSymbol(item.symbol)}
                            disabled={busy || !!pendingOrder}
                            aria-pressed={selected === item.symbol}
                          >
                            <strong>{item.symbol}</strong>
                            <span>{money(item.price)}</span>
                          </button>
                        ))}
                      </div>
                    </section>

                    <section
                      className="panel positions-panel"
                      aria-labelledby="positions-title"
                    >
                      <div className="panel-heading">
                        <div className="heading-inline">
                          <h2 id="positions-title">Your positions</h2>
                          <span className="count-badge">
                            {data.positions.length}
                          </span>
                        </div>
                        <span className="muted">Long only · USD</span>
                      </div>
                      <div className="table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th scope="col">Asset</th>
                              <th scope="col" className="numeric">
                                Shares
                              </th>
                              <th scope="col" className="numeric">
                                Avg. cost
                              </th>
                              <th scope="col" className="numeric">
                                Value
                              </th>
                              <th scope="col" className="numeric">
                                Unrealized P&L
                              </th>
                              <th scope="col" className="numeric">
                                Weight
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {data.positions.map((item) => (
                              <tr key={item.symbol}>
                                <td>
                                  <button
                                    className="asset-button"
                                    disabled={busy || !!pendingOrder}
                                    onClick={() => {
                                      chooseSymbol(item.symbol);
                                      ticketRef.current?.scrollIntoView({
                                        behavior: "smooth",
                                        block: "center",
                                      });
                                    }}
                                  >
                                    <span className="asset-avatar">
                                      {item.symbol[0]}
                                    </span>
                                    <span>
                                      <strong>{item.symbol}</strong>
                                      <small>{item.name}</small>
                                    </span>
                                  </button>
                                </td>
                                <td className="numeric">{item.quantity}</td>
                                <td className="numeric muted">
                                  {money(item.averageCost)}
                                </td>
                                <td className="numeric">
                                  {money(item.marketValue)}
                                </td>
                                <td
                                  className={`numeric ${item.unrealizedPnl >= 0 ? "positive" : "negative"}`}
                                >
                                  {signedMoney(item.unrealizedPnl)}
                                </td>
                                <td className="numeric">
                                  <span className="allocation">
                                    {item.allocation.toFixed(1)}%
                                    <span className="allocation-bar">
                                      <span
                                        style={{
                                          width: `${Math.max(0, Math.min(item.allocation, 100))}%`,
                                        }}
                                      />
                                    </span>
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {data.positions.length === 0 && (
                        <div className="empty-state">
                          <h3>A fresh starting point</h3>
                          <p>
                            Place a simulated buy order to open your first
                            position.
                          </p>
                        </div>
                      )}
                      <div className="panel-footer">
                        <span>Position value</span>
                        <strong>{money(data.account.invested)}</strong>
                      </div>
                    </section>

                    <section
                      className="panel watchlist-panel"
                      aria-labelledby="watchlist-title"
                    >
                      <div className="panel-heading">
                        <div className="heading-inline">
                          <h2 id="watchlist-title">Watchlist</h2>
                          <span className="count-badge">
                            {data.watchlist.length}
                          </span>
                        </div>
                        <span className="muted">
                          Star an asset to keep it here
                        </span>
                      </div>
                      <div className="watchlist-grid">
                        {data.quotes
                          .filter((item) =>
                            data.watchlist.includes(item.symbol),
                          )
                          .map((item) => (
                            <div className="watch-card" key={item.symbol}>
                              <button
                                className="watch-symbol"
                                onClick={() => chooseSymbol(item.symbol)}
                                disabled={busy || !!pendingOrder}
                              >
                                <strong>{item.symbol}</strong>
                                <span>{item.name}</span>
                              </button>
                              <div>
                                <strong>{money(item.price)}</strong>
                                <button
                                  className="star-button watched"
                                  onClick={() => void toggleWatch(item.symbol)}
                                  aria-label={`Remove ${item.symbol} from watchlist`}
                                  disabled={busy || !!pendingOrder}
                                >
                                  ★
                                </button>
                              </div>
                            </div>
                          ))}
                      </div>
                      {data.watchlist.length === 0 && (
                        <p className="empty-state">
                          Your watchlist is empty. Choose assets below to start
                          following them.
                        </p>
                      )}
                      <div
                        className="watchlist-add"
                        aria-label="Edit watchlist"
                      >
                        {data.quotes.map((item) => (
                          <button
                            key={item.symbol}
                            className={
                              data.watchlist.includes(item.symbol)
                                ? "watched"
                                : ""
                            }
                            aria-pressed={data.watchlist.includes(item.symbol)}
                            onClick={() => void toggleWatch(item.symbol)}
                            disabled={busy || !!pendingOrder}
                          >
                            <span aria-hidden="true">
                              {data.watchlist.includes(item.symbol) ? "★" : "☆"}
                            </span>{" "}
                            {item.symbol}
                          </button>
                        ))}
                      </div>
                    </section>
                  </div>

                  <div className="side-column">
                    <section
                      className="panel order-panel"
                      aria-labelledby="ticket-title"
                      ref={ticketRef}
                    >
                      <div className="panel-heading">
                        <h2 id="ticket-title">Trade ticket</h2>
                        <span className="subtle-badge">PAPER</span>
                      </div>
                      <form onSubmit={reviewOrder}>
                        <div
                          className="side-toggle"
                          role="group"
                          aria-label="Order side"
                        >
                          <button
                            type="button"
                            className={side === "buy" ? "buy-active" : ""}
                            aria-pressed={side === "buy"}
                            onClick={() => {
                              setSide("buy");
                              setTicketError("");
                            }}
                            disabled={busy || !!pendingOrder}
                          >
                            Buy
                          </button>
                          <button
                            type="button"
                            className={side === "sell" ? "sell-active" : ""}
                            aria-pressed={side === "sell"}
                            onClick={() => {
                              setSide("sell");
                              setTicketError("");
                            }}
                            disabled={busy || !!pendingOrder}
                          >
                            Sell
                          </button>
                        </div>
                        <label htmlFor="order-symbol">Asset</label>
                        <select
                          id="order-symbol"
                          value={selected}
                          onChange={(event) => chooseSymbol(event.target.value)}
                          disabled={busy || !!pendingOrder}
                        >
                          {data.quotes.map((item) => (
                            <option key={item.symbol} value={item.symbol}>
                              {item.symbol} — {item.name}
                            </option>
                          ))}
                        </select>
                        <label htmlFor="order-quantity">
                          Quantity <span>Whole shares</span>
                        </label>
                        <div className="quantity-input">
                          <input
                            id="order-quantity"
                            aria-label="Quantity"
                            type="number"
                            min="1"
                            max="10000"
                            step="1"
                            value={quantity}
                            onChange={(event) => {
                              setQuantity(event.target.value);
                              setTicketError("");
                            }}
                            required
                            disabled={busy || !!pendingOrder}
                            aria-describedby="quantity-help"
                          />
                          <span>shares</span>
                        </div>
                        <p id="quantity-help" className="field-hint">
                          {position?.quantity ?? 0} shares currently held
                        </p>
                        <div className="order-breakdown">
                          <div>
                            <span>Order type</span>
                            <strong>Simulated market</strong>
                          </div>
                          <div>
                            <span>Sample price</span>
                            <strong>{quote ? money(quote.price) : "—"}</strong>
                          </div>
                          <div>
                            <span>Fees</span>
                            <strong>$0.00</strong>
                          </div>
                          <div className="estimated-total">
                            <span>Estimated total</span>
                            <strong>
                              {quantityValid ? money(total) : "—"}
                            </strong>
                          </div>
                        </div>
                        {ticketError && (
                          <p className="ticket-error" role="alert">
                            {ticketError}
                          </p>
                        )}
                        {pendingOrder ? (
                          <div className="order-review">
                            <h3>
                              {uncertainOrder
                                ? "Confirm the order outcome"
                                : "Review your paper order"}
                            </h3>
                            <p>
                              {pendingOrder.side === "buy" ? "Buy" : "Sell"}{" "}
                              <strong>
                                {pendingOrder.quantity} {pendingOrder.symbol}
                              </strong>{" "}
                              for{" "}
                              <strong>
                                {money(
                                  pendingOrder.quantity *
                                    (data.quotes.find(
                                      (item) =>
                                        item.symbol === pendingOrder.symbol,
                                    )?.price ?? 0),
                                )}
                              </strong>
                              .
                            </p>
                            <button
                              type="button"
                              className={`button primary ${pendingOrder.side === "sell" ? "sell-button" : ""}`}
                              onClick={() => void placeOrder()}
                              disabled={busy}
                            >
                              {busy
                                ? "Submitting…"
                                : uncertainOrder
                                  ? "Retry same order"
                                  : "Confirm paper trade"}
                              <Icon name="arrow" />
                            </button>
                            {!uncertainOrder && (
                              <button
                                type="button"
                                className="button quiet"
                                onClick={() => {
                                  setPendingOrder(null);
                                  setTicketError("");
                                }}
                                disabled={busy}
                              >
                                Back to editing
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            type="submit"
                            className={`button primary ${side === "sell" ? "sell-button" : ""}`}
                            disabled={
                              busy || !quote || !quantityValid || !enough
                            }
                          >
                            Review {side} order
                            <Icon name="arrow" />
                          </button>
                        )}
                        {!enough && quantityValid && !pendingOrder && (
                          <p className="field-hint negative">
                            {side === "buy"
                              ? "Not enough available cash."
                              : "Not enough shares to sell."}
                          </p>
                        )}
                        <p className="order-note">
                          <span className="status-dot" /> Only simulated funds
                          will be used.
                        </p>
                      </form>
                    </section>
                    <section className="practice-note">
                      <div className="note-icon">
                        <Icon name="chart" size={22} />
                      </div>
                      <span className="small-label">MAKE EACH TRADE COUNT</span>
                      <h3>Practice with a plan.</h3>
                      <p>
                        Size your position, review the numbers, and track the
                        outcome. Your paper portfolio is yours to explore.
                      </p>
                      <button onClick={() => setActiveTab("activity")}>
                        View trade activity <Icon name="arrow" size={16} />
                      </button>
                    </section>
                  </div>
                </div>
              ) : (
                <section
                  className="panel activity-panel"
                  aria-labelledby="activity-title"
                >
                  <div className="panel-heading">
                    <div className="heading-inline">
                      <h2 id="activity-title">Executed trades</h2>
                      <span className="count-badge">
                        {filteredOrders.length}
                      </span>
                    </div>
                    <button
                      className="button secondary compact"
                      onClick={exportOrders}
                      disabled={filteredOrders.length === 0}
                    >
                      <Icon name="download" /> Export CSV
                    </button>
                  </div>
                  <div className="activity-filters">
                    <div>
                      <label htmlFor="activity-search">Search symbol</label>
                      <input
                        id="activity-search"
                        type="search"
                        placeholder="e.g. AAPL"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="activity-side">Side</label>
                      <select
                        id="activity-side"
                        value={filter}
                        onChange={(event) => setFilter(event.target.value)}
                      >
                        <option value="all">All trades</option>
                        <option value="buy">Buys</option>
                        <option value="sell">Sells</option>
                      </select>
                    </div>
                    <span className="muted">
                      Times shown in your local timezone
                    </span>
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Executed</th>
                          <th scope="col">Asset</th>
                          <th scope="col">Side</th>
                          <th scope="col" className="numeric">
                            Shares
                          </th>
                          <th scope="col" className="numeric">
                            Fill price
                          </th>
                          <th scope="col" className="numeric">
                            Total
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredOrders.map((order) => (
                          <tr key={order.id}>
                            <td>
                              <time dateTime={order.createdAt}>
                                {new Date(order.createdAt).toLocaleString()}
                              </time>
                            </td>
                            <td>
                              <strong>{order.symbol}</strong>
                            </td>
                            <td>
                              <span className={`side-badge ${order.side}`}>
                                {order.side}
                              </span>
                            </td>
                            <td className="numeric">{order.quantity}</td>
                            <td className="numeric">{money(order.price)}</td>
                            <td className="numeric">{money(order.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {filteredOrders.length === 0 && (
                    <div className="empty-state">
                      <Icon name="chart" size={32} />
                      <h3>
                        {data.orders.length
                          ? "No matching trades"
                          : "Your story starts with a trade"}
                      </h3>
                      <p>
                        {data.orders.length
                          ? "Try another symbol or side filter."
                          : "Your executed paper orders will appear here."}
                      </p>
                      {data.orders.length === 0 && (
                        <button
                          className="button secondary"
                          onClick={() => setActiveTab("overview")}
                        >
                          Open the trade ticket
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}

              <footer className="workspace-footer">
                <span>
                  <span className="status-dot" /> Local simulation{" "}
                  <span className="footer-divider">·</span> Updated{" "}
                  {new Date(data.asOf).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                <button
                  onClick={() => setResetConfirm(true)}
                  disabled={busy || !!pendingOrder}
                >
                  <Icon name="reset" size={14} /> Reset practice account
                </button>
              </footer>
              <dialog
                className="reset-dialog"
                ref={resetDialogRef}
                aria-labelledby="reset-title"
                aria-describedby="reset-description"
                onCancel={(event) => {
                  if (busy) event.preventDefault();
                  else setResetConfirm(false);
                }}
              >
                <h2 id="reset-title">Start fresh?</h2>
                <p id="reset-description">
                  This resets your simulated cash, positions, and watchlist, and
                  permanently clears your local trade history. Export any trades
                  you want to keep first.
                </p>
                <div className="dialog-actions">
                  <button
                    className="button secondary"
                    autoFocus
                    onClick={() => setResetConfirm(false)}
                    disabled={busy}
                  >
                    Keep practicing
                  </button>
                  <button
                    className="button danger"
                    onClick={() => void resetPortfolio()}
                    disabled={busy}
                  >
                    {busy ? "Resetting…" : "Reset account"}
                  </button>
                </div>
              </dialog>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
