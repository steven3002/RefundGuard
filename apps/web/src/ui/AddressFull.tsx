/** A full address in groups of four, so it can be compared character by character. */
export function AddressFull({ address }: { address: string }) {
  const body = address.startsWith("0x") ? address.slice(2) : address;
  const prefix = address.startsWith("0x") ? "0x" : "";
  const groups = body.match(/.{1,4}/g) ?? [];
  return (
    <code className="address" title={address}>
      {prefix}
      {groups.join(" ")}
    </code>
  );
}
