# Principles

What the Desk is for, and the rules every screen and every feature answers to.

## Why it exists

A person working with an ops bot through a team chat tool ends up driving all of their work through that tool's threads. It works until there are dozens of threads: state is spread across generations of threads, the person keeps asking for summaries to be printed again, things that need them pop up with no way to put them down safely, and routines deliver a pile of pings every morning.

The Desk is one structured place where the person and their bot drive the work, which still feels like chat where that counts. The chat tools stay, as the bot's presence among other people. The Desk is for the two of them.

## Principles

1. **A thread is the base unit.** Anything can start as a message, on a whim, with nothing decided about it. Nothing has to be named, filed or planned to exist. The one exception is a [pad](pads.md), the person's own page to type into: it is a second place to start, and it is no conversation. The bot can start one too, and [only with something to say](model.md#a-thread-the-bot-starts).
2. **Structure is earned, step by step.** A thread gains structure only when the person or the bot gives it some: a name, a done-when, a stream, projects, a place on today's list. Each step stands alone, can come in any order, and can be undone. No step loses the conversation.
3. **One path through the day.** The front page is one page for the day. It lays out a short ordered list for today and shows one thing at a time, with the day's calendar and the day's [pad](pads.md) under it. Everything else is one tap behind it. A person who opens the Desk should know what to do next without choosing.
4. **A buffer, with release times.** Whatever the bot computes lands on the Desk at once, but it reaches the person's attention only in a list released at set times. Between lists only a breaker gets through.
5. **Putting something down is safe.** "Not now" moves a thing to the back with no thought. "Snooze" takes it out of sight until a time or an event, and it comes back by itself. Neither costs a message to the bot or a line in a thread.
6. **The board holds the state.** Every stream and every project shows its current state where it lives, kept current by the bot. Nobody asks for a summary to be printed again.
7. **Compute, do not store, whose move it is.** Ready, waiting and blocked follow from what a piece of work depends on and what it awaits. They are never typed in. A project's own state is another thing: whether it moves, waits or is finished is a field the bot keeps.
8. **Show the work.** From the moment a message is sent, the person can see where it is and what the bot is doing. While the bot works, they see its steps and can stop it. Speed matters less than being able to see and to stop.
9. **Finishing is felt.** Done has a visible result and a small moment. The wording states facts and permission, never pressure.
10. **Opt in, part by part.** The Desk runs for a deployment with only the kit. Everything that reaches outside it is an extension the deployment turns on.
11. **Private by default.** The Desk is reached over the deployment's private network. It holds one person's work, and it is not a team tool.
12. **An approval is a record.** When the bot needs the person's yes, it asks once, in the thread where the work is, naming each action and its target. The answer is given there, kept as a record, and is what an agent acts on. Nobody approves the same thing twice in two places.
13. **Never without a bot.** The Desk is an extension of the kit. A configured bot sets it up and drives it, and nobody uses it without one. So a part of the Desk may count on the bot to configure it, fill it and keep it current, and no part is designed for a person alone.
14. **The Desk keeps only what is the Desk's.** It keeps what serves its own workflows and state. Content it works on that matters outside the Desk is kept in the bot's repository, in records whose shape a declared [contract](contracts.md) names, and the Desk works on it there. A branch of its own in that repository counts, as for [pads](pads.md). The test: would this still matter if the Desk were replaced tomorrow? Then it belongs in the bot's repository.
15. **The person's work never waits for the bot.** What the person does on the Desk takes effect at once, and does not by itself take the bot's attention. The bot learns of a change at its next cycle. What was not addressed to it, such as a pad, it reads only when it is asked or in a routine that says so.

## Words

- **Thread**: a conversation between the person and the bot. The base unit.
- **Stream**: a standing part of the person's life or work. It is tended, not finished, and never ends. The test for a new one: would it still exist after everything open in it closed?
- **Project**: a piece of work that ends. It has a done-when and a state, and it lives in one stream at most.
- **Upkeep**: a thread, a task or a note that belongs straight to a stream, and to no project.
- **Daily list**: the ordered path for one day, released once.
- **Breaker**: an item allowed to reach the person between lists.
- **Approval**: the person's recorded yes or no to named actions. Each yes is for one action, once.
