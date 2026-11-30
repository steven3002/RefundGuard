# AI usage

RefundGuard is an AI-native support agent. This file explains how the model works inside the product, what code checks around it, and how AI was used to build the project.

## The model inside the product

Each chat turn makes one call to a chat-completions endpoint that the deployer plugs in with settings (`AI_ENDPOINT`, `AI_KEY` and optionally `AI_MODEL`). The model returns one decision in a fixed JSON format. It never holds a key and never calls a payment function.

## What code checks

Every decision is checked by code before anything happens on chain, and the chain and the contracts cap every outcome.

## How AI was used to build it
