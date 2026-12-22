// Limited-time events. Each has a window (UTC dates) and turns itself on and off.
// Update this file when Valve announces a new event.

export const EVENTS_LIVE = [
  {
    id: 'broker-xmas-2026',
    name: 'The Christmas Broker',
    from: '2026-12-22T00:00:00Z',
    to: '2027-01-13T00:00:00Z', // the winter event ends January 12, 2027
    unlocks: [420, 840, 1260, 1680], // 7, 14, 21 and 28 minutes
    rules: [
      'His items are free. A new tier opens at 7:00, 14:00, 21:00 and 28:00.',
      'Pick one item per tier. They go in four separate Broker slots, so they don\'t use your 12 item slots.',
      'While he\'s around you get 5 active item slots instead of 4.',
      'Find him at his booth on Broadway. Holiday booths were also added near each team\'s left Lane Guardian.',
    ],
    // From early reports of the game files on the day he arrived. Names and effects can change.
    items: [
      { name: 'Hand Warmers', what: 'Immune to fire rate slows.' },
      { name: 'Mistletoe', what: 'Bind yourself to an allied hero.' },
      { name: 'Gift Exchange', what: 'Swap places with an allied hero.' },
      { name: 'Santa\'s Workshop', what: 'Using an active item gives you bonus Spirit Power for a short time.' },
      { name: 'Ghost of Christmas Past', what: 'Go back to where you were a few seconds ago, with the health and stamina you had then.' },
      { name: 'Ghost of Christmas Present', what: 'Imbues a non-ultimate ability: a bigger cast that doesn\'t use its cooldown or charges.' },
      { name: 'Ghost of Christmas Yet To Come', what: 'Target an enemy hero and mark three of the four quarters of the map.' },
      { name: 'Popgun', what: '' },
      { name: 'Secret Santa', what: '' },
      { name: 'Long Winter\'s Nap', what: '' },
      { name: 'Peppermint', what: '' },
    ],
    tips: [
      'Defensive picks like Ghost of Christmas Past and Hand Warmers help most when you get caught a lot.',
      'Mistletoe and Gift Exchange are strongest when your team stays together.',
      'Ghost of Christmas Yet To Come is great for finding a target before your team pushes or takes Mid Boss.',
    ],
    source: 'https://undeadlock.com/game/broker',
  },
];

export function activeEvents(at = Date.now()) {
  return EVENTS_LIVE.filter((e) => at >= Date.parse(e.from) && at < Date.parse(e.to));
}
export const brokerLive = (at = Date.now()) => activeEvents(at).find((e) => e.id.startsWith('broker'));

// Shop items that are event-only (free Broker items, corrupted items): kept out of normal builds.
const EVENT_ITEM = /xmas|christmas|holiday|broker|corrupt/i;
export function isEventItem(raw) {
  const names = EVENTS_LIVE.flatMap((e) => e.items.map((i) => i.name.toLowerCase()));
  return EVENT_ITEM.test(String(raw.class_name || '')) || names.includes(String(raw.name || '').toLowerCase());
}
