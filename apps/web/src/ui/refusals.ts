import { classifyEvmWindowRejection } from "@qorechain/evm";
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";

/** The contracts' errors in plain English. */
export const CONTRACT_ERRORS: Record<string, string> = {
  NotMerchant: "Only the shop owner's account can do this.",
  NotRefunder: "Only the shop's refund account can send an instant refund.",
  SameAccount: "The shop owner, the refund account and the refund assistant must be three different accounts.",
  NotAgent: "Only the refund assistant's account can do this.",
  NotVault: "Only the refund vault can record a refund.",
  IsPaused: "Refunds are paused by the shop owner.",
  UnknownOrder: "There is no such order.",
  OverRefundable: "This is more than is left to refund on the order. It may already have been refunded.",
  ZeroAmount: "The amount must be above zero.",
  NonceUsed: "This signed text has already been used.",
  Expired: "This signed text has expired. Please sign a new one.",
  InsufficientReserve: "The refund reserve doesn't hold enough for this refund.",
  WrongPayment: "Please pay exactly the item's price.",
  ItemUnavailable: "This item is not for sale right now.",
  BadSignature: "The shop owner's signature does not match this text.",
  BadSignatureLength: "The post-quantum signature has the wrong length.",
  ReservedPrefix: "This text uses a reserved prefix and can't be signed.",
  KeyNotRegistered: "The shop owner's post-quantum key is not registered on chain.",
  PossessionNotProven: "The shop owner's post-quantum key has no proof of possession on chain.",
  UnsupportedAlgorithm: "The shop owner's key is not an ML-DSA-87 key.",
  PrecompileInactive: "QoreChain's post-quantum check is not available on this network.",
  PrecompileCallFailed: "QoreChain's post-quantum check failed.",
  TransferFailed: "The payment could not be sent.",
  ForwardFailed: "The payment could not be forwarded to the shop.",
  VaultAlreadySet: "The shop is already linked to its refund vault.",
  ZeroAddress: "An address is missing.",
  StringsInsufficientHexLength: "A signed text could not be built.",
};

const WINDOW_REMEDY: Record<string, string> = {
  "no-pqc-key": "Your account has no registered post-quantum key yet. Make one transaction in QoreX first.",
  "no-window": "QoreX needs to open an EVM window for this payment. Approve it in QoreX and try again.",
  exhausted: "Your EVM window has run out. Approve a new one in QoreX and try again.",
  invalid: "The chain refused the window's limits.",
};

/** Turns a contract revert, a wallet refusal or a window refusal into one plain-English sentence. */
export function refusalMessage(err: unknown): string {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    const name = reverted instanceof ContractFunctionRevertedError ? reverted.data?.errorName : undefined;
    if (name && CONTRACT_ERRORS[name]) return CONTRACT_ERRORS[name];
    if (err.walk((e) => e instanceof UserRejectedRequestError)) return "You cancelled the request in your wallet.";
  }
  const code = (err as { code?: unknown })?.code;
  if (code === 4001) return "You cancelled the request in your wallet.";
  const window = classifyEvmWindowRejection(err);
  if (window && WINDOW_REMEDY[window]) return WINDOW_REMEDY[window];
  if (err instanceof Error && err.name === "QorexError") return err.message;
  return "Something went wrong. Please try again.";
}
