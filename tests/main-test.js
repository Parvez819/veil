import { createMockBackend } from "./backend-mock.js";
import { start } from "../web/app.js";

start(() => createMockBackend(), {
  firebase: { apiKey: "test-key" },
  downloadUrl: "https://github.com/owner/veil/releases/latest/download/veil.apk",
});
