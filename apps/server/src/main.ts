import { startServer } from "./server";

const server = await startServer();
const stop = () => {
  void server.close().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
