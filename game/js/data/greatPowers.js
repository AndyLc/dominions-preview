// The great powers: the worst of the independents, far from any capital. Each one changes the map
// in its own way for as long as its lord lives. What they do is in engine/greatDeeds.js.
//
// color: its mark on the map; weight: how often it turns up; what: what it does; stop: how it ends.
const HILL_NAMES = {
  given: ['Hroth', 'Gorrun', 'Skarn', 'Urzok', 'Brakka', 'Thuld', 'Vorg', 'Dragga', 'Ulfar', 'Roska'],
  by: ['the Tall', 'Red-Hand', 'the Hungry', 'Kin-Killer', 'Tower-Breaker', 'of the High Snow', 'Many-Clans', 'the Unbowed'],
};

export const GREAT_POWERS = [
  { kind: 'dead', color: '#9fb8b0', weight: 3, given: ['King Aldric', 'Queen Ysmere', 'Lord Oswin', 'Dame Hester'], by: ['Under-Barrow', 'the Unburied', 'the Cold', 'of the Long Night'],
    what: 'Raises the fallen of every battlefield within ten tiles of the hold.', stop: 'Kill the leader and no more will rise.' },
  { kind: 'dragon', color: '#e0b83a', weight: 3, given: ['Vhaurok', 'Sythrax', 'Ormagar', 'Ashmaw'], by: ['the Burning Hill', 'Eater of Kings', 'the Long Hunger', 'who Sleeps on Gold'],
    what: 'Demands gold from one realm after another, and burns the land of those who refuse.', stop: 'Kill it and the demands end.' },
  { kind: 'infernals', color: '#e2602c', weight: 2, given: ['Azgareth', 'Belzhur', 'Maltheris', 'Ozruth'], by: ['of the Red Door', 'the Unpaid', 'of the Ninth Pit', 'Oathcollector'],
    what: 'Burned land spreads from the hell gate every turn. It pays its owner nothing.', stop: 'Kill the leader or take the gate, and the land heals.' },
  { kind: 'fae', color: '#4fa05c', weight: 2, given: ['Queen Ailith', 'Queen Ysolde', 'Lord Hawthorn', 'Lord Alder'], by: ['of Thorns', 'the Unforgiving', 'of the Hollow Oak', 'who Remembers'],
    what: 'Cursed wildwood spreads from the grove every turn. Armies that end a turn in it lose men.', stop: 'Kill the leader or take the grove, and the wood dies back.' },
  { kind: 'nomads', color: '#b89562', weight: 2, given: ['Khan Temur', 'Khatun Borte', 'Khan Oghul', 'Khan Arslan'], by: ['of the Endless Sky', 'Horse-Lord', 'the Thunder', 'Nine-Tails'],
    what: 'Moves the whole camp every few turns, closer to the richest realm.', stop: 'Catch the camp between moves and kill the leader.' },
  { kind: 'goblins', color: '#a9b04a', people: 'ratfolk', weight: 2, given: ['King Skrit', 'King Gnawtooth', 'Queen Vermina', 'King Pox'], by: ['of the Deep Runs', 'Thousand-Tails', 'the Plague-Fed', 'Under-All'],
    what: 'Founds a new nest every few turns, and every nest sends out raiders.', stop: 'Kill the leader and no new nests will answer to anyone.' },
  { kind: 'empire', color: '#8d7bc4', weight: 2, given: ['Legate Varro', 'Legate Cassia', 'Legate Corvin', 'Legate Drusus'], by: ['the Faithful', 'of the Ninth', 'Last of the Line', 'Oath-Keeper'],
    what: 'Unclaimed towns, mines and keeps nearby go over to the Old Empire one by one.', stop: 'Kill the leader and they go their own way again.' },
  { kind: 'pirates', color: '#4e86a0', weight: 2, given: ['Admiral Hesk', 'Captain Morrow', 'Captain Sable', 'Captain Wrack'], by: ['Black-Keel', 'the Drowned', 'Salt-Hand', 'No-Quarter'],
    what: 'Lands raiders on any coast in the world.', stop: 'Kill the leader and the fleet breaks up.' },
  { kind: 'celestials', color: '#efe2b4', weight: 1.5, given: ['Seraph Oriel', 'Seraph Zadkiel', 'Seraph Ithuriel', 'Seraph Camael'], by: ['of the Scales', 'the Unblinking', 'of the Last Dawn', 'the Just'],
    what: 'Marches on whichever realm holds the most land.', stop: 'Kill the leader, or let another realm grow larger than you.' },
  { kind: 'barbarians', color: '#9c6b3c', weight: 2, ...HILL_NAMES,
    what: 'Brings the bandit and goblin camps nearby under one banner.', stop: 'Kill the leader and the camps fall out with each other.' },
  { kind: 'cultists', color: '#c4557a', weight: 2, given: ['Mother Vesna', 'Prophet Malik', 'Mother Isaura', 'Prophet Orsen'], by: ['of the Red Veil', 'the Thirsting', 'of the Ninth Bell', 'the Bled'],
    what: 'Prepares a rite that will open a hell gate. Every captive brings it closer.', stop: 'Kill the leader before the rite is done.' },
  { kind: 'giants', color: '#94a3b8', weight: 2, ...HILL_NAMES,
    what: 'Marches on forts and towers first, and breaks their walls.', stop: 'Kill the leader and the rest go back to sleep.' },
];

const BY_KIND = Object.fromEntries(GREAT_POWERS.map((p) => [p.kind, p]));
export const greatPower = (kind) => BY_KIND[kind] || null;
