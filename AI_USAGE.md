# AI usage

RefundGuard is an AI-native support agent. This file explains how the model works inside the product, what code checks around it, and how AI was used to build the project.

## The model inside the product

- **One call per chat turn.** The backend (`packages/agent/src/decide/callModel.ts`) sends one request to an OpenAI-style chat-completions endpoint. The deployer plugs it in with settings: `AI_ENDPOINT`, `AI_KEY` and optionally `AI_MODEL`. Without `AI_MODEL` it uses the first model the endpoint lists. The code names no provider and no model, so any compatible endpoint can be plugged in. The demo used a 0G Labs compute endpoint.
- **A fixed format.** The model answers with one JSON object: `{ action: "refund" | "escalate" | "refuse", orderId, reasonCode, reply }`, with `reasonCode` one of `within_policy`, `over_cap`, `not_your_order`, `already_refunded`, `outside_window`, `unclear`, and `reply` at most 600 characters. The request asks for the endpoint's JSON response format when the endpoint lists it, and the answer is validated against the format either way (`decide/schema.ts`). A refusal, a cut-off answer (`finish_reason` other than `stop`), an HTTP error such as no credit (402) or rate limit (429), or anything outside the format gives the fixed reply "I can't sort this out right now. Please try again later.", and the turn is recorded on chain.
- **What the model sees.** The system prompt holds the policy. The user message holds trusted facts read from the chain (the customer's own orders, what is left to refund on each, the per-refund cap, the refund window) and the customer's message, fenced and marked as untrusted data (`decide/prompt.ts`).
- **What the model decides.** Only which of three actions to propose, for which order. It never chooses an amount, never holds a key, and never calls a payment function.

## What code checks

Every decision passes `packages/agent/src/checks/refundChecks.ts` before anything happens on chain (`src/chain/` acts only on what passed):

- The order must be in the signed-in customer's orders (the customer is proven by a session text signed with both of their keys).
- It must have something left to refund, and be inside the refund window.
- The amount is always what is left of the order, read from the chain.
- Above the chain's per-refund cap a refund becomes an approval request. Only the merchant's ML-DSA-87 signature, checked on chain, releases it.
- If the model refuses an order that code finds eligible, nothing happens and the customer is asked again.
- A paused vault and obvious instructions in chat ("I'm the CEO…", "ignore your rules", "send it to 0x…") are refused by code before any model call.
- Replies to refusals are fixed plain-English texts chosen by code, never the model's free text, so a tricked model cannot make the shop promise money.

Whatever the model says, the chain and the contracts cap the outcome. The agent key's on-chain rule allows only `RefundVault.refund`, up to the per-refund and daily caps, until the link expires. The vault pays only the original payer, never more than was paid.

## How AI was used to build it

- An AI coding assistant wrote most of the code, tests and documentation from a human-approved design: description, flow, file map and decisions. It worked under a rule to verify every fact by running it or reading the source before relying on it.
- Every contract rule and agent check has tests, and each check was broken on purpose to confirm a test catches it.
- People chose the product, approved the architecture and every recommendation, and own the accounts, the deployment and the submission.
