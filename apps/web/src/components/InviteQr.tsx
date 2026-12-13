import { encode } from "uqr";
import { inviteUrl } from "../route";
import { ids } from "../testids";

export function inviteMatrix(origin: string, code: string, encoder = encode) {
  return encoder(inviteUrl(origin, code), { border: 4 });
}

export function InviteQr({ origin, code }: { origin: string; code: string }) {
  const qr = inviteMatrix(origin, code);
  return (
    <svg
      className="invite-qr"
      data-testid={ids.qr}
      role="img"
      aria-label="Room invite QR code"
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      shapeRendering="crispEdges"
    >
      {qr.data.flatMap((row, y) =>
        row.map((ink, x) =>
          ink ? <rect key={`${x}:${y}`} x={x} y={y} width="1" height="1" fill="currentColor" /> : null,
        ),
      )}
    </svg>
  );
}
