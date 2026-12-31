// What the scripts in cycle.d run: tells the Desk that the bot is working, or idle. The core shows
// what an end script prints, and stops the cycle when a begin script fails. So this prints nothing
// on stdout and always exits 0, and whatever went wrong is one line on stderr.
import { readSettings, reportPresence } from "./desk-lib.mjs";

const [state] = process.argv.slice(2);
try {
  await reportPresence(readSettings(), { state });
} catch (error) {
  console.error(`the Desk was not told that the bot is ${state}: ${error.message.split("\n")[0]}`);
}
