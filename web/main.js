import config from "./config.js";
import { createBackend } from "./backend-firebase.js";
import { start } from "./app.js";

start(() => createBackend(config), config);
