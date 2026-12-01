import { createInterface } from "node:readline";
import { Writable } from "node:stream";

import { validateMnemonic } from "@qorechain/sdk";

/**
 * Reads the merchant's mnemonic without echoing it. It is kept only in memory for the command that
 * asked for it and never written anywhere. Piped input (no terminal) is read as one line.
 */
export async function promptMnemonic(question = "Merchant mnemonic (hidden): "): Promise<string> {
  const answer = process.stdin.isTTY ? await hiddenQuestion(question) : await firstLine();
  const mnemonic = answer.trim().split(/\s+/).join(" ");
  if (!validateMnemonic(mnemonic)) throw new Error("That is not a valid BIP-39 mnemonic.");
  return mnemonic;
}

function hiddenQuestion(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!muted) process.stdout.write(chunk, encoding as BufferEncoding);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

async function firstLine(): Promise<string> {
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk.toString();
    if (input.includes("\n")) break;
  }
  const line = input.split(/\r?\n/)[0];
  if (!line?.trim()) throw new Error("No mnemonic was given.");
  return line;
}
