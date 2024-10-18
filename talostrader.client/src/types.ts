export interface Quote {
  symbol: string;
  name: string;
  price: number;
  previousClose: number;
  history: number[];
}

export interface Position {
  symbol: string;
  name: string;
  quantity: number;
  averageCost: number;
  price: number;
  marketValue: number;
  unrealizedPnl: number;
  allocation: number;
}

export interface Order {
  id: string;
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  total: number;
  createdAt: string;
}

export interface OrderRequest {
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  clientOrderId: string;
  sessionId: string;
}

export interface Dashboard {
  mode: "paper";
  sessionId: string;
  asOf: string;
  account: {
    id: string;
    name: string;
    currency: string;
    cash: number;
    equity: number;
    invested: number;
    unrealizedPnl: number;
    realizedPnl: number;
  };
  quotes: Quote[];
  positions: Position[];
  orders: Order[];
  watchlist: string[];
}
