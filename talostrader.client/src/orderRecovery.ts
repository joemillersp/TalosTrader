import type { OrderRequest } from "./types";

const storageKey = "talos.pending-order.v1";

export function recoverOrder(): { order: OrderRequest | null; error: string } {
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (!saved) return { order: null, error: "" };
    const order = JSON.parse(saved) as Partial<OrderRequest> | null;
    if (
      !order ||
      typeof order !== "object" ||
      typeof order.symbol !== "string" ||
      !/^[A-Z]{1,10}$/.test(order.symbol) ||
      (order.side !== "buy" && order.side !== "sell") ||
      !Number.isInteger(order.quantity) ||
      (order.quantity ?? 0) < 1 ||
      (order.quantity ?? 0) > 10000 ||
      typeof order.clientOrderId !== "string" ||
      order.clientOrderId.length > 100 ||
      typeof order.sessionId !== "string" ||
      order.sessionId.length > 100 ||
      !order.sessionId ||
      !order.clientOrderId
    ) {
      return {
        order: null,
        error:
          "The saved order recovery record is unreadable. Reset the practice account before placing another trade.",
      };
    }
    return {
      order: order as OrderRequest,
      error:
        "An earlier order has an unconfirmed result. Retry the same order to safely check or complete it.",
    };
  } catch {
    return {
      order: null,
      error:
        "Browser session storage is unavailable. Enable it before submitting a paper trade.",
    };
  }
}

export function rememberOrder(order: OrderRequest) {
  sessionStorage.setItem(storageKey, JSON.stringify(order));
}

export function forgetOrder() {
  sessionStorage.removeItem(storageKey);
}
