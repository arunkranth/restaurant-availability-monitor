import { app } from "./app.js";
import { config } from "./config.js";

app.listen(config.apiPort, () => {
  console.log(`✅ API listening on port ${config.apiPort}`);
});
