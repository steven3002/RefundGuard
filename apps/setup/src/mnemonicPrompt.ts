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

function firstLine(): Promise<string> {
  const rl = createInterface({ input: process.stdin, terminal: false });
  return new Promise((resolve, reject) => {
    rl.once("line", (line) => {
      rl.close();
      resolve(line);
    });
    rl.once("close", () => reject(new Error("No mnemonic was given.")));
  });
}
