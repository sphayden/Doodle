import { createRoot } from "react-dom/client";
import "./theme/fonts";
import "./theme/theme.css";
import { applyFlags } from "./theme/flags";
import { initLayout } from "./theme/layout";
import { App } from "./App";
import { initRoomClient } from "./room/socket";

applyFlags();
initLayout();
initRoomClient();
createRoot(document.getElementById("root")!).render(<App />);
