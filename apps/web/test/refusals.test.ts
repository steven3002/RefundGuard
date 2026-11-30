import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, encodeErrorResult, parseAbi } from "viem";
import { describe, expect, it } from "vitest";

import { shopAbi, vaultAbi } from "../src/chain/generated/contracts.js";
import { CONTRACT_ERRORS, refusalMessage } from "../src/ui/refusals.js";

const abiErrors = [...vaultAbi, ...shopAbi].filter((x) => x.type === "error").map((x) => (x as { name: string }).name);

function reverted(abi: readonly unknown[], errorName: string, args: readonly unknown[] = []) {
  const data = encodeErrorResult({ abi: abi as never, errorName, args } as never);
  return new BaseError("reverted", { cause: new ContractFunctionRevertedError({ abi: abi as never, data, functionName: "x" }) });
}

describe("refusals", () => {
  it("cover every error the contracts can raise", () => {
    for (const name of new Set(abiErrors)) expect(CONTRACT_ERRORS[name], name).toBeTruthy();
  });

  it("map each revert to its plain-English message", () => {
    const abi = parseAbi(["error IsPaused()", "error OverRefundable(uint256,uint256,uint256)", "error NotMerchant()", "error BadSignature()", "error NonceUsed(uint256)"]);
    expect(refusalMessage(reverted(abi, "IsPaused"))).toBe("Refunds are paused by the shop owner.");
    expect(refusalMessage(reverted(abi, "OverRefundable", [1n, 0n, 2n]))).toMatch(/already have been refunded/);
    expect(refusalMessage(reverted(abi, "NotMerchant"))).toBe("Only the shop owner's account can do this.");
    expect(refusalMessage(reverted(abi, "BadSignature"))).toBe("The shop owner's signature does not match this text.");
    expect(refusalMessage(reverted(abi, "NonceUsed", [7n]))).toBe("This signed text has already been used.");
  });

  it("explain a cancelled request and an unknown failure", () => {
    expect(refusalMessage(new UserRejectedRequestError(new Error("rejected")))).toBe("You cancelled the request in your wallet.");
    expect(refusalMessage({ code: 4001 })).toBe("You cancelled the request in your wallet.");
    expect(refusalMessage(new Error("boom"))).toBe("Something went wrong. Please try again.");
  });
});
