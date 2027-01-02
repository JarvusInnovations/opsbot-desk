/* Sample data for mock H: mock G's data plus conversations. Everything here is invented: projects, agents, questions, dates.
   stream: id, name, pin, cap (most open efforts), summary (one live line kept by an agent). Streams never complete.
   project: id, name, stream, lane, pin (a place set by hand, or null), last_touched_by_me, last_touched_by_agent, touches {me, agent}, keys (words the drop box sorts by)
   item: an effort, a bounded piece of work with a done_when, closed with evidence (or a question, k ask). id, p project, t title, k task|ask, m whose move (You or an agent), a hours since it moved, due,
         depends_on [item ids], awaits (text naming an outside blocker), why, act (main button), timer, claim {by, mins},
         aim (an id from aims, or none for upkeep), landed / breaker (arrived after the list was released), came (it returned from a snooze),
         plan {goal, done_when, steps [id, t, depends_on, awaits, done, evidence]} for work with no spec-driven project,
         q questions, by who asked, d detail for the opened question.
   Ready, waiting and blocked are never stored. The page works them out from depends_on and awaits. */
window.BOARD_H = (() => {
  const now = '2026-12-31T09:10:00';
  const ago = d => d == null ? null : new Date(new Date(now) - d * 864e5).toISOString();
  const project = (id, name, stream, lane, pin, me, agent, tMe, tAgent, keys) => ({ id, name, stream, lane, pin, last_touched_by_me: ago(me), last_touched_by_agent: ago(agent), touches: { me: tMe, agent: tAgent }, keys: keys.split(' ') });
  const projects = [
    project('trail', 'Trail map', 'making', 'build', 1, 0.5, 0.01, 61, 140, 'trail map offline tiles route app'),
    project('paper', 'Paperwork', 'books', 'chore', 2, 1, 0.2, 24, 30, 'form insurance letter bank paperwork sign'),
    project('race', 'Spring race', 'personal', 'health', 3, 1, null, 38, 0, 'run race pace knee shoes km'),
    project('garden', 'Balcony', 'personal', 'personal', null, 2, 6, 19, 3, 'lemon plant pot soil balcony water seeds'),
    project('server', 'Home server', 'house', 'build', null, 3, 0.1, 22, 88, 'server disk container dns router'),
    project('invoices', 'Stall accounts', 'books', 'chore', null, 4, 0.3, 17, 41, 'bill jar stall pay'),
    project('taxes', 'Taxes', 'books', 'chore', null, 9, 1, 8, 26, 'tax receipt return deduction'),
    project('photos', 'Photo archive', 'personal', 'personal', null, 6, 0.4, 11, 52, 'photo album scan picture'),
    project('strength', 'Strength', 'personal', 'health', null, 2, null, 16, 0, 'squat gym lift strength stretch'),
    project('synth', 'Synth kit', 'making', 'build', null, 5, null, 14, 0, 'synth solder filter sound'),
    project('bike', 'Bike', 'personal', 'personal', null, 3, null, 6, 0, 'bike brake chain wheel'),
    project('handbook', 'Props book', 'theatre', 'chore', null, 7, 2, 9, 12, 'props book chapter'),
    project('kitchen', 'Kitchen shelf', 'personal', 'personal', null, 11, null, 7, 0, 'shelf kitchen bracket paint'),
    project('recipes', 'Recipe box', 'personal', 'personal', null, 8, 12, 9, 5, 'recipe soup bread cook'),
    project('sleep', 'Sleep', 'personal', 'health', null, 4, null, 8, 0, 'sleep bed early lamp'),
    project('site', 'Stall website', 'market', 'build', null, 16, 5, 12, 20, 'website page font post'),
    project('backup', 'Backups', 'house', 'build', null, 20, 1.5, 5, 34, 'backup restore drive'),
    project('car', 'Car service', 'personal', 'chore', null, 19, null, 3, 0, 'car tyre service garage'),
    project('reading', 'Reading list', 'personal', 'personal', null, 13, null, 10, 0, 'book read chapter library'),
    project('language', 'Language', 'personal', 'personal', null, 24, null, 13, 0, 'verbs words lesson language'),
    project('weather', 'Weather box', 'making', 'build', null, 71, 3, 9, 14, 'weather sensor rain battery'),
    project('camping', 'Camping kit', 'personal', 'personal', null, 96, 8, 6, 4, 'tent camp stove sleeping'),
    project('dentist', 'Dentist', 'personal', 'health', null, 58, 2, 2, 3, 'dentist tooth appointment'),
    project('chess', 'Chess bot', 'gadgets', 'build', null, 64, null, 21, 0, 'chess engine move'),
    project('sensor', 'Soil sensor', 'gadgets', 'build', null, 102, null, 8, 0, 'moisture probe'),
    project('laptop', 'Old laptop', 'house', 'chore', null, 120, null, 2, 0, 'laptop wipe'),
    project('games', 'Game night', 'personal', 'personal', null, 66, null, 6, 0, 'game dice friends'),
    project('garage', 'Storage room', 'personal', 'chore', null, 140, null, 3, 0, 'boxes storage'),
    project('stars', 'Star chart', 'personal', 'build', null, 150, null, 9, 0, 'star sky telescope'),
    project('keyboard', 'Keyboard build', 'personal', 'build', null, 131, null, 11, 0, 'keycap switch'),
    project('glasses', 'Glasses', 'personal', 'health', null, 84, null, 2, 0, 'glasses lens'),
    project('juggling', 'Juggling', 'personal', 'health', null, 190, null, 5, 0, 'balls juggle'),
    project('pingpong', 'Table tennis', 'personal', 'health', null, 118, null, 8, 0, 'table tennis bat'),
  ];

  projects.push(
    project('costumes', 'Costume list', 'theatre', 'build', null, 3, 0.6, 18, 47, 'costume size act actor'),
    project('posters', 'Show posters', 'theatre', 'build', null, 27, 9, 6, 15, 'poster print show'),
    project('frame', 'Photo frame', 'house', 'build', null, 5, 0.8, 15, 60, 'frame album picture'),
    project('feeder', 'Bird feeder camera', 'gadgets', 'build', null, 2, 0.5, 20, 72, 'bird feeder camera'),
    project('labels', 'Jam labels', 'market', 'build', null, 4, 1, 16, 38, 'jam label printer'),
    project('concert', 'Spring concert', 'choir', 'chore', null, 6, 2, 12, 19, 'concert song programme'),
    project('songbook', 'Songbook', 'choir', 'chore', null, 33, 14, 5, 9, 'songbook duet'),
    project('party', 'Street party', 'street', 'personal', null, 8, 4, 9, 6, 'street party chairs'),
    project('lanterns', 'Lantern parade', 'street', 'personal', null, 49, 21, 4, 3, 'lantern parade'));

  /* Streams are standing lanes. They stay open and never complete. */
  const stream = (id, name, pin, cap, by, h, t) => ({ id, name, pin, cap, summary: { t, h, by } });
  const streams = [
    stream('making', 'Making things', 1, 10, 'Mason', 0.3, 'The trail map is close to its first testers. Night colors are half done, and offline waits on one answer from you.'),
    stream('books', 'Books and admin', 2, 10, 'Clerk', 0.2, 'December is matched up to payment 7 of 11. The insurance form is ready to send.'),
    stream('theatre', 'Theatre group', null, 7, 'Mason', 5, 'Two of three acts have their costumes. The props book has one chapter left to agree.'),
    stream('house', 'House and machines', null, 7, 'Scout', 2, 'One disk logs errors, and the files are safe on the other. The photo frame plays its first album.'),
    stream('gadgets', 'Gadgets', null, 7, 'Mason', 9, 'The feeder camera sees every visit now. It is still too chatty.'),
    stream('market', 'Market stall', null, 7, 'Clerk', 12, 'The jam labels are with the printer for a last look. The stall website has four broken links.'),
    stream('choir', 'Choir', null, 7, 'Scout', 28, 'The spring concert has its songs. Two of five programme notes are written.'),
    stream('street', 'The street', null, 7, 'Clerk', 50, 'Eleven people signed up for the street party. The permit is in the post.'),
    stream('personal', 'Personal', null, 20, 'Scout', 0.1, 'Week five of twelve on the race plan. 212 of 400 scans have names, and the back wheel is at the shop.') ];

  const yn = (text, rec) => ({ text, type: 'yesno', rec });
  const pick = (text, options, rec) => ({ text, type: 'choice', options, rec });
  const items = [
    /* on today's path */
    { id: 'form', p: 'paper', t: 'Send the insurance form', k: 'task', m: 'You', a: 20, due: '2027-01-04', aim: 'paper', why: 'It is filled in already. Signing and sending takes about four minutes.', act: 'I sent it', won: 'Form sent.',
      plan: { goal: 'Get the December bill paid back.', done_when: 'The insurer has the signed form.', steps: [
        { id: 's1', t: 'Find the policy number', done: true, evidence: 'On last year’s letter, scanned December 29' },
        { id: 's2', t: 'Fill in the form', done: true, evidence: 'form-december.pdf, saved by Clerk at 8:02 am' },
        { id: 's3', t: 'Sign page two' },
        { id: 's4', t: 'Send it', depends_on: ['s3'] } ] } },
    { id: 'night', p: 'trail', t: 'Give the map its night colors', k: 'task', m: 'You', a: 14, aim: 'map', came: true, why: 'You stopped mid-idea yesterday, and the branch is still open.', act: 'Start the block', timer: true, won: 'Night colors, done.' },
    { id: 'offline', p: 'trail', t: 'How should the map work offline?', k: 'ask', m: 'You', a: 3, by: 'Mason', aim: 'map', why: 'Mason can build it today once you choose.', act: 'Answer it',
      q: [pick('When there is no signal, the map should:', ['Save the route', 'Save the region', 'Ask each time'], 'Save the route')],
      d: { e: 'a minute', c: 'Testers lose the map in the valley. Mason has all three ways sketched. They differ in how much space they take on the phone.',
        o: [['Saves a strip along the planned route, about 12 MB. Nothing to set up.', 'Saves the whole region, about 300 MB. Works if you wander off.', 'A question before every trip. Most control, one more tap.']],
        s: 'Mason keeps the sketches and works on the search box instead.' } },
    { id: 'lemon', p: 'garden', t: 'Repot the lemon tree', k: 'task', m: 'You', a: 48, why: 'It is mild until three, and the soil is by the door.', act: 'It is potted', won: 'The lemon tree has room now.' },
    { id: 'run', p: 'race', t: 'Easy run, 30 minutes', k: 'task', m: 'You', a: 24, due: '2026-12-31', aim: 'legs', why: 'The last session was hard on your legs, so today is slow on purpose.', act: 'Start the run', timer: true, won: 'Run done, 30 easy minutes.' },
    { id: 'field', p: 'trail', t: 'Try the offline map on a walk', k: 'task', m: 'You', a: 3, depends_on: ['offline'], aim: 'map', why: 'A short loop with no signal is enough.', act: 'I tried it', won: 'Tested on a real walk.' },
    { id: 'wheel', p: 'bike', t: 'Pick up the back wheel', k: 'task', m: 'You', a: 30, awaits: 'a call from the bike shop', why: 'The shop is on the way home.', act: 'I have it', won: 'Wheel is home.' },

    { id: 'table', p: 'games', t: 'Confirm the table for Saturday', k: 'task', m: 'You', a: 0.3, due: '2027-01-01', landed: '8:52 am', breaker: 'due inside 48 hours', why: 'The restaurant holds it until tomorrow noon. One message does it.', act: 'I confirmed it', won: 'Table confirmed.' },
    /* landed after the list was released */
    { id: 'fees', p: 'paper', t: 'Read the bank’s new fee table', k: 'task', m: 'You', a: 0.4, landed: '8:47 am', held: 'no date in it' },
    { id: 'startl', p: 'race', t: 'Look over the start list', k: 'task', m: 'You', a: 0.2, landed: '8:58 am', held: 'the race is in March' },
    { id: 'lake', p: 'photos', t: 'Pick the best lake photos', k: 'task', m: 'You', a: 0.1, landed: '9:04 am', held: 'Scout sorts the 36 files first' },
    /* snoozed earlier */
    { id: 'paint', p: 'kitchen', t: 'Choose the shelf paint', k: 'task', m: 'You', a: 75, snooze: { txt: 'when a reply comes' } },
    { id: 'invite', p: 'site', t: 'Read the new front page', k: 'task', m: 'You', a: 60, snooze: { txt: 'when the build finishes' } },

    /* questions elsewhere */
    { id: 'disk', p: 'server', t: 'Replace the older disk now?', k: 'ask', m: 'You', a: 7, by: 'Scout', due: '2027-01-01', q: [yn('Order a new disk for the home server?', 'Yes')],
      d: { e: 'a minute', c: 'One of the two disks reported three read errors this week. Both hold the same files, so nothing is lost.', o: [['Scout orders the same model and writes the swap steps.', 'Scout checks again on Sunday and tells you if the count goes up.']], s: 'The nightly check goes on.', f: 'The disk reports itself as healthy. The error log does not agree.' } },
    { id: 'rate', p: 'invoices', t: 'Which price for the big order?', k: 'ask', m: 'You', a: 26, by: 'Clerk', due: '2027-01-05', q: [pick('The order of forty jars goes on the bill at:', ['The bulk price', 'The stall price'], 'The bulk price')],
      d: { e: 'a minute', c: 'The order came in December. The price list names both prices and does not say which one applies.', o: [['Forty jars, a little lower.', 'Forty jars, as on any market day.']], s: 'The bill waits as a draft.' } },
    { id: 'taxq', p: 'taxes', t: 'Three things for the tax folder', k: 'ask', m: 'You', a: 30, by: 'Clerk', q: [yn('Count the desk as a work expense?', 'Yes'), pick('Phone bill, work share:', ['Half', 'A third', 'None'], 'Half'), yn('Is the folder of old receipts safe to archive?')],
      d: { e: 'two minutes', c: 'Clerk sorted 64 receipts. These three need a person to decide.', o: [['It goes in with the receipt.', 'It stays out.'], ['Half of twelve bills.', 'A third of twelve bills.', 'The bills stay out.'], ['Clerk moves it to the archive.', 'It stays where it is.']], s: 'Clerk leaves all three out and marks them.' } },
    { id: 'rain', p: 'weather', t: 'Put the rain gauge on solar?', k: 'ask', m: 'You', a: 74, by: 'Mason', q: [yn('Switch the rain gauge from battery to a small solar panel?')], d: { e: 'a minute', c: 'The battery lasted five weeks. A small panel would end the swapping.', o: [['Mason picks a panel and draws the wiring.', 'Mason sets a battery reminder.']], s: 'It stays on battery.' } },
    { id: 'tent', p: 'camping', t: 'Keep or sell the old tent?', k: 'ask', m: 'You', a: 190, by: 'Scout', q: [pick('The old tent:', ['Keep it', 'Sell it', 'Give it away'])], d: { e: 'a minute', c: 'It is whole, but two people no longer fit with bags.', o: [['It stays in the storage room.', 'Scout writes a listing for you to check.', 'Scout finds two places that take tents.']], s: 'It stays.' } },
    { id: 'tooth', p: 'dentist', t: 'Morning or late appointment?', k: 'ask', m: 'You', a: 50, by: 'Clerk', due: '2027-01-08', q: [pick('For the check-up in January:', ['Early morning', 'End of the day'], 'Early morning')], d: { e: 'a minute', c: 'The practice has both free in the third week.', o: [['8:10 am, and the day is yours after.', '5:20 pm, after work.']], s: 'Clerk asks again next week.' } },

    /* agents */
    { id: 'tiles', p: 'trail', t: 'Make map tiles load faster', k: 'task', m: 'Mason', a: 0.2, claim: { by: 'Mason', mins: 37 } },
    { id: 'scans', p: 'photos', t: 'Name and date 400 scans', k: 'task', m: 'Scout', a: 0.1, claim: { by: 'Scout', mins: 82 } },
    { id: 'match', p: 'invoices', t: 'Match December payments', k: 'task', m: 'Clerk', a: 0.3, claim: { by: 'Clerk', mins: 12 } },
    { id: 'savemap', p: 'trail', t: 'Build the offline map', k: 'task', m: 'Mason', a: 3, depends_on: ['offline'] },
    { id: 'search', p: 'trail', t: 'Search box for place names', k: 'task', m: 'Mason', a: 20 },
    { id: 'swap', p: 'server', t: 'Write the disk swap steps', k: 'task', m: 'Scout', a: 7, depends_on: ['disk'] },
    { id: 'dns', p: 'server', t: 'Tidy the network names', k: 'task', m: 'Mason', a: 33 },
    { id: 'dec', p: 'invoices', t: 'Send the December bill', k: 'task', m: 'Clerk', a: 26, depends_on: ['rate'], due: '2027-01-05' },
    { id: 'sortr', p: 'taxes', t: 'File the last 12 receipts', k: 'task', m: 'Clerk', a: 28, depends_on: ['taxq'] },
    { id: 'faces', p: 'photos', t: 'Group photos by trip', k: 'task', m: 'Scout', a: 15, depends_on: ['scans'] },
    { id: 'restore', p: 'backup', t: 'Test a full restore', k: 'task', m: 'Mason', a: 36 },
    { id: 'claimf', p: 'paper', t: 'Watch for the insurer’s reply', k: 'task', m: 'Clerk', a: 20, depends_on: ['form'] },
    { id: 'feed', p: 'site', t: 'Fix the broken links', k: 'task', m: 'Mason', a: 120 },

    /* yours, not on today's path */
    { id: 'bank', p: 'paper', t: 'Sign the bank’s address form', k: 'task', m: 'You', a: 60, due: '2027-01-08' },
    { id: 'passport', p: 'paper', t: 'Renew the passport', k: 'task', m: 'You', a: 90, awaits: 'the photo prints',
      plan: { goal: 'A valid passport before spring.', done_when: 'The new one is in the drawer.', steps: [
        { id: 's1', t: 'Book the counter', done: true, evidence: 'Booked for January 19, 10:20 am' }, { id: 's2', t: 'Bring the photos', awaits: 'the photo prints' }, { id: 's3', t: 'Hand it in', depends_on: ['s2'] } ] } },
    { id: 'tide', p: 'race', t: 'Choose the long run for Saturday', k: 'task', m: 'You', a: 26, due: '2027-01-02' },
    { id: 'shoes', p: 'race', t: 'New running shoes', k: 'task', m: 'You', a: 55, awaits: 'the shop’s restock on January 6' },
    { id: 'seeds', p: 'garden', t: 'Order spring seeds', k: 'task', m: 'You', a: 70 },
    { id: 'rack', p: 'server', t: 'Label the cables', k: 'task', m: 'You', a: 80 },
    { id: 'squat', p: 'strength', t: 'Write down Tuesday’s weights', k: 'task', m: 'You', a: 40 },
    { id: 'filter', p: 'synth', t: 'Solder the filter board', k: 'task', m: 'You', a: 118, awaits: 'two capacitors in the post' },
    { id: 'chapter', p: 'handbook', t: 'Read chapter two', k: 'task', m: 'You', a: 66 },
    { id: 'bracket', p: 'kitchen', t: 'Put up the second bracket', k: 'task', m: 'You', a: 200 },
    { id: 'soup', p: 'recipes', t: 'Write down the lentil soup', k: 'task', m: 'You', a: 170 },
    { id: 'tyres', p: 'car', t: 'Book the tyre change', k: 'task', m: 'You', a: 210 },

    /* the other streams */
    { id: 'third', p: 'costumes', t: 'Costumes for the third act', k: 'task', m: 'Mason', a: 5 },
    { id: 'names', p: 'costumes', t: 'Send the last sizes', k: 'task', m: 'You', a: 27, awaits: 'two of the actors' },
    { id: 'cut', p: 'frame', t: 'Load the last three albums', k: 'task', m: 'Scout', a: 19, depends_on: ['restore'] },
    { id: 'quiet', p: 'feeder', t: 'How often may the camera write?', k: 'ask', m: 'You', a: 9, by: 'Mason', q: [pick('On a busy morning, the feeder camera may send:', ['One summary', 'Three pictures', 'Every bird it sees'], 'Three pictures')], d: { e: 'a minute', c: 'It sent 14 pictures yesterday. Most were sparrows, and few mattered.', o: [['One note at noon, with a list.', 'The three clearest birds, as they come.', 'Nothing is held back.']], s: 'It goes on as it is.' } },
    { id: 'chatty', p: 'feeder', t: 'Make the camera quieter', k: 'task', m: 'Mason', a: 9, depends_on: ['quiet'] },
    { id: 'rules', p: 'feeder', t: 'Write down which birds it knows', k: 'task', m: 'You', a: 64 },
    { id: 'look', p: 'labels', t: 'Last look at the jam labels', k: 'task', m: 'Clerk', a: 12, awaits: 'the printer’s reply' },
    { id: 'cal', p: 'labels', t: 'Take no order past the last jar', k: 'task', m: 'Mason', a: 22 },
    { id: 'sect', p: 'concert', t: 'Write the programme notes', k: 'task', m: 'You', a: 45, due: '2027-01-11' },
    { id: 'refs', p: 'songbook', t: 'Find two more duets', k: 'task', m: 'Scout', a: 70 },
    { id: 'permit', p: 'party', t: 'Get the street closed for the day', k: 'task', m: 'Clerk', a: 50, awaits: 'the city’s letter' },
    { id: 'gloves', p: 'party', t: 'Borrow chairs for thirty', k: 'task', m: 'You', a: 88 },

    /* settled */
    { id: 'x1', p: 'trail', t: 'Contour lines on the map', k: 'task', m: 'Mason', a: 19, done: true },
    { id: 'x2', p: 'trail', t: 'Bigger trail names', k: 'task', m: 'You', a: 38, done: true },
    { id: 'x3', p: 'paper', t: 'Phone contract cancelled', k: 'task', m: 'You', a: 26, done: true },
    { id: 'x4', p: 'race', t: 'Intervals, six times 400 m', k: 'task', m: 'You', a: 44, done: true },
    { id: 'x5', p: 'server', t: 'Updates on both machines', k: 'task', m: 'Mason', a: 50, done: true },
    { id: 'x6', p: 'photos', t: 'Shoebox one scanned', k: 'task', m: 'Scout', a: 31, done: true },
    { id: 'x7', p: 'invoices', t: 'November paid in full', k: 'task', m: 'Clerk', a: 60, done: true },
    { id: 'x8', p: 'garden', t: 'Moved the herbs inside', k: 'task', m: 'You', a: 52, done: true },
    { id: 'y1', p: 'costumes', t: 'Costumes for two acts', k: 'task', m: 'Mason', a: 70, done: true },
    { id: 'y2', p: 'frame', t: 'Load the first album', k: 'task', m: 'Scout', a: 62, done: true },
    { id: 'y3', p: 'feeder', t: 'Camera sees every visit', k: 'task', m: 'Mason', a: 34, done: true },
    { id: 'y4', p: 'labels', t: 'Second round of label notes', k: 'task', m: 'Clerk', a: 71, done: true },
    { id: 'y5', p: 'party', t: 'Sign-up sheet for the street party', k: 'task', m: 'Clerk', a: 58, done: true },
  ];
  /* what done means for each effort, and what a closed one was closed with */
  const done_when = {
    form: 'The insurer has the signed form.', night: 'The map is easy to read outside after dark.', table: 'The restaurant has your yes.', run: '30 minutes are in, at a pace you can talk at.', field: 'The map stays up for the whole loop.', wheel: 'The wheel is back on the bike.', lemon: 'The tree is in the bigger pot.',
    fees: 'You know whether anything costs more.', startl: 'You know your start time.', lake: 'Ten photos are picked.', paint: 'One color is chosen.', invite: 'You said yes or marked what to change.',
    tiles: 'A full map shows in under two seconds on a slow line.', scans: 'All 400 scans have a name and a date.', match: 'All eleven payments have a bill.', savemap: 'The map opens with no signal.', search: 'Typing three letters finds the place.', swap: 'The steps fit on one page.', dns: 'Every machine has one name.', dec: 'The bill is sent.', sortr: 'No receipt is loose.', faces: 'Every trip has its own folder.', restore: 'One full copy came back and opened.', claimf: 'The reply is filed.', feed: 'No link on the site is broken.',
    bank: 'The bank has the signed form.', passport: 'The new passport is in the drawer.', tide: 'The route is picked.', shoes: 'New shoes, two short runs in.', seeds: 'The order is placed.', rack: 'Every cable has a label.', squat: 'Tuesday’s numbers are written down.', filter: 'The board passes a sound.', chapter: 'Your notes are in the margin.', bracket: 'The shelf holds a full pot.', soup: 'Someone else could cook it.', tyres: 'A date is in the calendar.',
    third: 'The third act is dressed.', names: 'Every actor is on one list.', cut: 'Every album plays on the frame.', chatty: 'It sends at most three pictures a morning.', rules: 'One page lists the birds.', look: 'The printer says yes.', cal: 'A jam that is sold out takes no order.', sect: 'All five songs have a note.', refs: 'Both duets are in the book.', permit: 'The permit is on paper.', gloves: 'Thirty chairs are in the garage.' };
  const evidence = { x1: 'Merged as #112, checked on two phones', x2: 'Merged as #109', x3: 'Confirmation letter filed', x4: 'Six of six, logged Tuesday', x5: 'Both machines report the new version', x6: '188 scans in the shoebox-1 folder', x7: 'Bank shows both payments', x8: 'You marked it done Tuesday', y1: 'Two acts were dressed on Monday', y2: 'Forty pictures, no errors', y3: 'Two days without a missed bird', y4: 'The printer’s mail from Monday', y5: 'Sign-up sheet, 11 names' };
  items.forEach(i => { if (done_when[i.id]) i.done_when = done_when[i.id]; if (evidence[i.id]) i.evidence = evidence[i.id]; });
  /* projects that keep their own plans: the page reads the next one and never copies it */
  const specs = { trail: 'night-colors', server: 'disk-swap', site: 'link-check' };
  projects.forEach(p => { p.next_plan = specs[p.id]; });

  /* what an effort has made so far, shown as tabs on its page; phase is one of planning, research, building, in review, done */
  const art = (id, phase, a) => Object.assign(items.find(i => i.id === id), { phase, art: a });
  art('tiles', 'building', {
    draft: ['Tiles are fetched one by one today, and each one waits for the last.', 'The change asks for four at a time and keeps the last 200 on the phone.', 'On a slow line, the first full map should show in under two seconds.'],
    changes: [['map/tile-queue.js', 64, 12], ['map/cache.js', 38, 5], ['test/slow-line.test.js', 41, 0]],
    pr: { title: 'Fetch tiles four at a time', n: 118, lines: ['Draft, opened by Mason 21 minutes ago', '2 of 3 checks have passed, 1 is running'] },
    thread: [['You', 'Can it feel instant on the train?', '9:02 am'], ['Mason', 'Close. The second visit is instant. The first takes about two seconds.', '9:05 am'], ['Mason', 'Timing it on a slow line now.', '9:08 am']] });
  art('night', 'in review', {
    draft: ['Two palettes: one dark blue, one near black.', 'Trails stay the brightest thing on the map in both.', 'Water is told apart by a pattern, so it does not depend on color.'],
    changes: [['style/night.json', 112, 0], ['map/theme.js', 18, 7], ['settings/look.js', 9, 2]],
    pr: { title: 'Night colors for the map', n: 116, lines: ['Ready for you, opened by Mason yesterday', 'All 3 checks have passed'] },
    thread: [['Mason', 'Both palettes are in. The near black one reads better outside.', 'yesterday, 6:10 pm'], ['You', 'Good. I want to tune the trail color myself.', 'yesterday, 6:22 pm']] });
  art('offline', 'research', {
    draft: ['Three ways to keep a map without signal, with the space each one takes.'],
    thread: [['Mason', 'All three work on my test phone. Which one should I build?', '6:10 am']] });
  art('form', 'in review', {
    draft: ['Claim for December, two receipts attached.', 'Every field is filled in. Your signature is on page two.'],
    thread: [['Clerk', 'The form is filled in and saved. Nothing is missing.', '8:02 am']] });
  art('scans', 'building', { changes: [['shoebox-2/names.csv', 212, 0]], thread: [['Scout', '212 of 400 are named. Six dates are blurry, and I am leaving those for you.', '9:06 am']] });
  art('match', 'building', { changes: [['2026-12/payments.csv', 7, 0]], thread: [['Clerk', 'Seven of eleven are matched so far.', '9:07 am']] });

  /* ---- conversations ----
     Every item is a thread. A message: w who, t text, h when shown, files, and for the assistant a run (steps, secs)
     and a card (link, file, pr or ask). A loose thread is an item with chat: true and no stream. */
  const say = (w, t, h, x) => ({ w, t, h, ...x });
  const chats = {
    night: [say('Mason', 'Both palettes are in. The near black one reads better outside.', 'yesterday, 6:10 pm'), say('You', 'Good. I want to tune the trail color myself.', 'yesterday, 6:22 pm'), say('Mason', 'It is yours. Everything else is ready to look at.', 'yesterday, 6:24 pm', { card: { kind: 'pr', t: 'Night colors for the map', n: 116, line: 'All 3 checks have passed' } })],
    offline: [say('You', 'The map went blank in the valley again.', 'today, 5:48 am'), say('Mason', 'All three ways to fix it work on my test phone. Which one should I build?', 'today, 6:10 am', { run: { steps: ['Reading your note', 'Trying a saved route', 'Trying a saved region', 'Measuring the space each one takes'], secs: 1310, state: 'done' }, card: { kind: 'ask' } })],
    tiles: [say('You', 'Can it feel instant on the train?', '9:02 am'), say('Mason', 'Close. The second visit is instant. The first takes about two seconds.', '9:05 am'), say('Mason', 'Timing it on a slow line now.', '9:08 am')],
    form: [say('Clerk', 'The form is filled in and saved. Nothing is missing but your signature.', '8:02 am', { card: { kind: 'file', t: 'form-december.pdf', line: '2 pages' } })],
    scans: [say('Scout', '212 of 400 are named. Six dates are blurry, and I am leaving those for you.', '9:06 am')],
    match: [say('Clerk', 'Seven of eleven are matched so far.', '9:07 am')],
    third: [say('Mason', 'The last sizes are the only thing missing.', 'today, 4:12 am')],
    look: [say('Clerk', 'The printer opened the labels last night. No reply yet.', 'yesterday, 9:20 pm')] };
  const unread = { offline: 1, tiles: 2, scans: 1, third: 1 };
  items.forEach(i => { if (chats[i.id]) i.msgs = chats[i.id]; if (unread[i.id]) i.unread = unread[i.id]; if (i.art) delete i.art.thread; });
  const loose = (id, t, a, msgs, x) => items.push({ id, t, a, msgs, k: 'task', m: 'You', chat: true, stream: null, ...x });
  loose('trip', 'Hut trip in May', 1.4, [say('You', 'Someone in the hiking club asked if we want to join the hut trip in May.', '7:40 am'), say('Assistant', 'The hut has eight beds left for the second weekend. Booking opens on January 15.', '7:41 am', { run: { steps: ['Reading the club’s thread', 'Opening the hut’s page', 'Checking your May weekends'], secs: 21, state: 'done' }, card: { kind: 'link', t: 'Hut booking, May', line: 'Opens January 15' } })], { named: true, unread: 1, ext: 'Team chat · #hiking-club thread' });
  loose('train', 'Is the night train worth it?', 13, [say('You', 'Is the night train worth it, or is flying just easier?', 'yesterday, 8:02 pm'), say('Assistant', 'The train costs about the same once you count a hotel night. It leaves at 9:40 pm and arrives at 7:55 am, so you lose no day.', 'yesterday, 8:03 pm', { run: { steps: ['Finding night trains on that route', 'Reading the fares', 'Looking up three flights', 'Adding the hotel night', 'Comparing door to door', 'Writing back'], secs: 42, state: 'done' }, card: { kind: 'file', t: 'train-or-plane.pdf', line: '1 page' } }), say('You', 'Nice. Let me sleep on it.', 'yesterday, 8:10 pm')], {});
  loose('rack2', 'Old bike rack', 40, [say('You', 'Do we still need the old bike rack?', 'Tuesday, 5:15 pm'), say('Assistant', 'You last mentioned it in June. Nothing here depends on it.', 'Tuesday, 5:15 pm')], {});
  const picks = [{ n: 'legend-before.png', img: true }, { n: 'legend-after.png', img: true }, { n: 'small-phone.png', img: true }, { n: 'notes.pdf', line: '2 pages' }, { n: 'route.gpx', line: '14 km' }, { n: 'voice-note.m4a', line: '0:38' }];

  return { now, picks, released: '8:30 am', streams, projects, items,
    /* this week's tokens for each effort, in thousands, by who spent them */
    burn: [['tiles', 90, 310, 1240], ['scans', 10, 220, 980], ['chatty', 60, 140, 610], ['night', 210, 90, 260], ['cal', 20, 110, 340], ['y2', 30, 120, 270], ['third', 25, 95, 240], ['match', 5, 160, 60], ['taxq', 15, 80, 45], ['swap', 5, 60, 70], ['sect', 70, 20, 40], ['y4', 10, 55, 30], ['refs', 0, 30, 48], ['permit', 0, 22, 0], ['form', 12, 38, 0]]
      .map(([item, you, loop, subagents]) => ({ item, you, loop, subagents })),
    aims: [
      { id: 'map', name: 'Map out', line: 'Ten people walk with the trail map this week.' },
      { id: 'paper', name: 'Paper clear', line: 'Nothing with a date on it is left in the pile.' },
      { id: 'legs', name: 'Legs', line: 'Three runs, one of them long.' } ],
    events: ['when a reply comes', 'when the pull request merges', 'when the build finishes'],
    path: ['form', 'night', 'offline', 'table', 'run', 'field', 'wheel'],
    chore_days: [true, false, true, true, true, true], /* the six days before today */
    agents: [
      { name: 'Mason', role: 'Builder', item: 'tiles', steps: ['Reading how tiles are cached', 'Trying a smaller tile size', 'Timing 40 loads on a slow line', 'Writing the change'] },
      { name: 'Scout', role: 'Researcher', item: 'scans', steps: ['Reading the date on scan 212', 'Naming scans 213 to 220', 'Checking a blurry date on scan 221'] },
      { name: 'Clerk', role: 'Bookkeeper', item: 'match', steps: ['Opening the December statement', 'Matching payment 7 of 11', 'Matching payment 8 of 11'] },
      { name: 'Mason', role: 'Builder', item: 'night', finished: true, took: '18 minutes', result: 'Drew two palettes and opened a pull request.', steps: ['Reading your last note', 'Trying a warmer trail color', 'Checking it against the dark one'] } ] };
})();
