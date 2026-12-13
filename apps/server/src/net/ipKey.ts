import { isIP } from "node:net";

/** Group native IPv6 addresses by their /64 while sharing keys for IPv4 and mapped IPv6. */
export function ipKey(address: string): string {
  if (isIP(address) !== 6) return address;

  // URL canonicalizes case, leading zeroes and embedded dotted IPv4. Scope IDs
  // identify a local interface and are irrelevant to a client's address prefix.
  const host = new URL(`http://[${address.split("%")[0]}]/`).hostname.slice(1, -1);
  const [prefix, suffix] = host.split("::") as [string, string?];
  const first = prefix ? prefix.split(":") : [];
  const last = suffix ? suffix.split(":") : [];
  const words = [...first, ...Array<string>(8 - first.length - last.length).fill("0"), ...last];
  if (words.slice(0, 5).every((word) => word === "0") && words[5] === "ffff") {
    const hi = Number.parseInt(words[6]!, 16);
    const lo = Number.parseInt(words[7]!, 16);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  }
  return `${words.slice(0, 4).join(":")}::/64`;
}
