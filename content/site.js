// All website words and photos live here so they're easy to change.
// Lines marked CONFIRM are details Kivvy & Carley should double-check before launch.

const photo = (name, alt, extra = {}) => ({ src: `/img/${name}.webp`, sm: `/img/${name}-sm.webp`, alt, ...extra });

module.exports = {
  // ---- Brand: everything the code needs to know about this property ----
  // (see TEMPLATE.md to reuse this site for another short-term rental)
  brand: {
    name: 'Amongst the Aspens',
    shortName: 'Aspens',
    domain: 'amongsttheaspens.com',
    propertyType: 'off-grid tiny house',
    city: 'Saco',
    region: 'Maine',
    regionCode: 'ME',
    postalCode: '04072',
    country: 'US',
    timezone: 'America/New_York',
    phone: '207-838-0117',
    areaLine: 'Saco, Maine, 10 minutes from Old Orchard Beach',
    mapQuery: 'Saco, ME 04072',
    taxLabel: 'Maine lodging tax',
    emailAccent: '#3e5a4c',
    instagramHandle: 'amongsttheaspens',
    fontsHref: 'https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;600;700&family=Young+Serif&display=swap',
    heroImageAlt: 'The Amongst the Aspens tiny house among tall trees in Saco, Maine',
  },

  name: 'Amongst the Aspens',
  tagline: 'An off-grid tiny house in the Saco woods',
  description:
    'Book Amongst the Aspens direct: an off-grid tiny house on our family land in Saco, Maine. Sleeps 5, dogs welcome, fire pit under string lights, 10 minutes to Old Orchard Beach.',
  location: 'Saco, Maine',
  hosts: 'Kivvy & Carley',
  footerBlurb: 'An off-grid tiny house on our family land in Saco, Maine.',
  social: {
    instagram: 'https://www.instagram.com/amongsttheaspens/',
    facebook: 'https://www.facebook.com/AmongstTheAspens',
    airbnb: 'https://www.airbnb.com/rooms/1251574023702961705',
    vrbo: 'https://www.vrbo.com/4464034',
  },

  hero: {
    image: photo('exterior-fire-pit', 'The tiny house in a clearing of tall trees, with fire pit chairs in the foreground'),
    headline: 'A tiny house in the Saco woods.',
    sub: 'Off-grid, on our family land, ten minutes from Old Orchard Beach. Sleeps five. Dogs welcome.',
  },

  facts: [
    ['Sleeps', '5 guests'],
    ['Beds', '2 queens, 1 twin, fold-out double'],          // CONFIRM
    ['Bath', '1 full bath with tub'],
    ['Dogs', 'Welcome, with a pet fee'],
    ['Check-in', 'After 3 PM, self check-in'],
    ['Check-out', 'By 10 AM'],
  ],

  intro: [
    'Amongst the Aspens is a tiny house tucked into a clearing on our land in Saco. Pine ceilings, a propane fireplace, a real kitchen, and two sleeping lofts fit inside. Outside there’s a fire pit, a deck, a picnic table, and string lights through the trees.',
    'It runs off-grid, so it’s quiet out here. You’re still ten minutes from the beach and twenty from Portland.',
  ],

  // Photo gallery (/gallery), grouped by room. The home page grid uses `featured`.
  galleryGroups: [
    { id: 'living', title: 'Living room', photos: [
      photo('living-room-length', 'Living room with built-in bench seating, a patterned runner and the loft staircase'),
      photo('living-room-fireplace', 'Bench seating facing the propane fireplace'),
      photo('gas-fireplace', 'Propane fireplace set into an arched alcove'),
      photo('fireplace-mirror', 'Propane fireplace with a mirror and shelf above'),
      photo('living-from-door', 'Living room seen from the Dutch front door'),
      photo('couch-fold-out-bed', 'The couch folded out into a double bed'),
      photo('staircase-living', 'Storage staircase up to the main loft'),
      photo('storage-stairs-fireplace', 'Staircase and fireplace seen from the front door'),
      photo('staircase-loft', 'Storage stairs climbing to the loft past a world map'),
      photo('house-from-loft', 'Looking down the length of the house from the loft'),
      photo('dutch-door-entry', 'Dutch front door and entry'),
      photo('hallway-kitchen', 'Hallway from the kitchen through to the living room'),
      photo('storage-closet', 'Closet with a vacuum and cleaning supplies'),
    ] },
    { id: 'kitchen', title: 'Kitchen', photos: [
      photo('kitchen-front', 'Kitchen with farmhouse sink, open shelves and a range'),
      photo('kitchen-wide', 'Kitchen with butcher-block counter, farmhouse sink and full-size fridge'),
      photo('kitchen-range-fridge', 'Range, full-size fridge and microwave'),
      photo('kitchen-farmhouse-sink', 'Farmhouse sink under the kitchen window'),
      photo('kitchen-counter-range', 'Butcher-block counter and tiled backsplash'),
      photo('coffee-wine-corner', 'Coffee maker and wine rack in the kitchen corner'),
      photo('kitchen-fold-down-bar', 'Window bar with stools next to the kitchen'),
      photo('window-bar-nook', 'Window bar with a pendant light'),
      photo('bar-window', 'Fold-down table and stool by the window'),
      photo('kitchen-dutch-door', 'Kitchen and Dutch door under the second loft'),
      photo('loft-and-kitchen', 'Kitchen beneath the loft, with bench seating'),
    ] },
    { id: 'lofts', title: 'Sleeping lofts', photos: [
      photo('main-loft-queen', 'Queen bed in the main loft under a pine ceiling'),
      photo('main-loft-queen-2', 'Main loft queen bed with a window at its head'),
      photo('main-loft-wide', 'Main loft with queen bed and windows on both sides'),
      photo('main-loft-view', 'Main loft looking toward the stairs'),
      photo('loft-bed-window', 'Loft bed beside built-in shelves'),
      photo('second-loft-bed', 'Second loft with a bed by the window'),
      photo('second-loft-wide', 'Second loft bed under the window'),
      photo('second-loft-railing', 'Second loft with its railing'),
      photo('loft-ladder', 'Ladder and railing up to the second loft'),
    ] },
    { id: 'bath', title: 'Bathroom', photos: [
      photo('bathroom-slab-door', 'Live-edge sliding door into the bathroom'),
      photo('bathroom-door', 'Bathroom door with a metal tree panel'),
      photo('tub-shower', 'Tub and shower with a pine-tree curtain'),
      photo('soaking-tub', 'Soaking tub with a handheld shower'),
      photo('shower-curtain', 'Pine-tree shower curtain and vanity'),
      photo('bathroom-vanity', 'Bathroom vanity and mirror'),
      photo('bathroom-vanity-window', 'Vanity, toilet and wood shelves by the window'),
      photo('bathroom-shelves', 'Wood shelves in the bathroom'),
    ] },
    { id: 'work', title: 'Workspace & laundry', photos: [
      photo('workspace-towels', 'Desk with stools and stacked towels'),
      photo('desk-green-wall', 'Workspace against a green wall'),
      photo('green-hallway', 'Green accent wall with a desk and shelves'),
      photo('washer-desk', 'Washer beside the desk'),
      photo('washer-under-stairs', 'Washer tucked under the stairs'),
    ] },
    { id: 'outside', title: 'Outside & after dark', photos: [
      photo('exterior-fire-pit', 'The tiny house among tall trees with fire pit seating'),
      photo('front-door', 'The front door from outside'),
      photo('exterior-night', 'The tiny house at night with string lights glowing over the deck'),
      photo('deck-string-lights-night', 'The deck at night under string lights'),
    ] },
    { id: 'area', title: 'Around Saco', photos: [
      photo('old-orchard-beach-pier', 'Old Orchard Beach pier at low tide'),
      photo('portland-wharf-street', 'Cobblestone Wharf Street in Portland’s Old Port'),
    ] },
  ],
  featured: ['living-room-length', 'kitchen-front', 'main-loft-queen', 'gas-fireplace', 'exterior-night'],

  // Recent Instagram posts shown on the site (newest first). Editable in admin → Social.
  instagramSeed: [
    'https://www.instagram.com/p/DeVKzbZM2ip/',
    'https://www.instagram.com/reel/DeFjjiBsz4I/',
    'https://www.instagram.com/reel/Dd-KTrIsqez/',
    'https://www.instagram.com/p/Dd2k95TMt4h/',
    'https://www.instagram.com/p/DdysLKHs756/',
    'https://www.instagram.com/p/DdxGeMPMT3T/',
    'https://www.instagram.com/p/Dduz8HnNluU/',
    'https://www.instagram.com/reel/Ddr92ITMW9g/',
    'https://www.instagram.com/p/DdoADytloOO/',
  ],

  sleeping: [
    { title: 'Main loft', body: 'Queen bed, windows on both sides, up a staircase with storage built into every step.', image: photo('main-loft-queen-2', 'Queen bed in the main loft') }, // CONFIRM
    { title: 'Second loft', body: 'Queen bed plus a twin, up a ladder. Great for kids who are steady climbers.', image: photo('second-loft-bed', 'Bed in the second loft') }, // CONFIRM
    { title: 'Living room', body: 'The couch folds out into a double bed. A Pack ’n Play is on hand for little ones.', image: photo('couch-fold-out-bed', 'Couch folded out into a double bed') },
  ],

  amenities: [
    { group: 'Kitchen', items: ['Gas range and oven', 'Full-size fridge and freezer', 'Microwave, toaster, coffee maker', 'Dishwasher', 'Pots, pans, dishes, wine glasses', 'Coffee and cooking basics'] },
    { group: 'Inside', items: ['Propane fireplace', 'Air conditioning (runs on the generator)', 'Ceiling fans and portable fans', 'Washing machine', 'Workspace and Wi-Fi', 'TV', 'Room-darkening shades'] },
    { group: 'Outside', items: ['Fire pit with seating', 'Deck and outdoor dining', 'Gas grill', 'Picnic table and umbrella', 'Hammock', 'Parking right at the house'] },
    { group: 'Bath & bedding', items: ['Tub and shower', 'Bed linens and towels', 'Shampoo, conditioner, body soap', 'Hair dryer', 'Extra pillows and blankets'] },
    { group: 'Safety', items: ['Smoke and CO detectors', 'Fire extinguisher', 'First aid kit', 'Exterior cameras on the parking area and entry only'] },
  ],

  offgrid: {
    heading: 'Off-grid, so here’s how it works',
    lead: 'The house isn’t connected to the power grid. Most guests never think about it, but a few have been caught off guard, so here it is up front.',
    image: photo('front-door', 'The front door of the tiny house'),
    // Short loop made from the real fireplace photo (only the flames move). Set to null to show the photo.
    video: { src: '/media/fireplace-loop.mp4', poster: '/media/fireplace-loop-poster.webp', alt: 'The propane fireplace with its flames flickering' },
    points: [
      { q: 'Air conditioning needs the generator', a: 'The AC only runs while the generator is on. Instructions are posted inside, and we’ll walk you through it if you call.' }, // CONFIRM wording
      { q: 'Generator fuel', a: 'The tank is full when you arrive. If you run low, fill the gas can at a nearby station, or we’ll swap in a full 5-gallon can for $25 (Venmo or cash).' },
      { q: 'Heat', a: 'The propane fireplace keeps the house warm on cool spring and fall nights.' },
      { q: 'Lofts and steps', a: 'The lofts are up a staircase and a ladder, and the front step is tall. Kids are welcome; little ones need a hand.' },
    ],
  },

  night: {
    heading: 'After dark',
    body: 'Light the fire pit, switch on the string lights, and stay out late. Out here it’s just the trees, the fire, and whoever you brought.',
    image: photo('exterior-night', 'The tiny house at night glowing under string lights'),
    image2: photo('deck-string-lights-night', 'The deck at night under string lights'),
  },

  seasons: [
    { name: 'Spring', months: 'Mid-April to May', body: 'The woods wake up and the beaches are still quiet. Cool nights are made for the propane fireplace and the fire pit.' },
    { name: 'Summer', months: 'June to August', body: 'Beach days at Old Orchard, rides at Funtown Splashtown, dinners in Portland, then long evenings under the string lights.' },
    { name: 'Fall', months: 'September and October', body: 'Crisp air, changing leaves and fewer crowds. The best fire pit weather of the year, right up to closing.' },
  ],

  howItWorks: [
    ['Book here', 'Pick your dates and pay a deposit. You get a confirmation email right away.'],
    ['Get your arrival details', 'We send the address, parking and entry details before you arrive.'],
    ['Let yourself in', 'Self check-in after 3 PM. Call or text us any time if you need anything.'],
    ['Head out by 10 AM', 'Gather the towels, take out the trash, turn off the fireplace and lights, and lock up. That’s it.'],
  ],

  ratings: [
    { source: 'Airbnb', score: '4.93', of: '5', note: 'Guest Favorite', url: 'https://www.airbnb.com/rooms/1251574023702961705' },
    { source: 'VRBO', score: '9.2', of: '10', note: 'Wonderful', url: 'https://www.vrbo.com/4464034' },
  ],

  area: {
    heading: 'Around Saco',
    lead: 'Close enough to the coast for a beach day, far enough out to hear the woods.',
    places: [
      ['Funtown Splashtown USA', '8 min'],
      ['Old Orchard Beach and the pier', '10 min'],
      ['Ferry Beach State Park', '10 min'],   // CONFIRM drive time
      ['Camp Ellis beach and jetty', '15 min'], // CONFIRM drive time
      ['Downtown Saco and Biddeford', '10 min'], // CONFIRM drive time
      ['Portland International Jetport', '20 min'],
      ['Portland’s Old Port', '20 min'],
    ],
    images: [
      photo('old-orchard-beach-pier', 'Old Orchard Beach pier at low tide'),
      photo('portland-wharf-street', 'Cobblestone Wharf Street in Portland’s Old Port'),
    ],
  },

  hostsNote: {
    heading: 'Hosted by Kivvy & Carley',
    body: 'We live on the property with our family, and the tiny house is our family’s project. We keep our distance during your stay, but we’re close by if anything comes up. Call or text any time.',
    badges: ['Airbnb Superhost', 'VRBO Premier Host'],
  },

  directPerks: [
    'No platform service fees',
    'Talk to us directly before and during your stay',
    'Same house, same rules, same calendar as Airbnb and VRBO',
  ],

  faq: [
    ['Is it really off-grid?', 'Yes. The house isn’t on the power grid. The air conditioning runs only while the generator is on; see “Off-grid, so here’s how it works” above.'],
    ['Can I bring my dog?', 'Yes. Up to two dogs, with a pet fee per dog added at checkout. Please pick up after them outside.'],
    ['How do payments work?', 'You pay a deposit when you book and we charge the rest to the same card 7 days before you arrive. Book within 7 days of arrival and you pay in full up front. Prices include Maine’s 9% lodging tax.'],
    ['What’s your cancellation policy?', '{{cancellation_policy}}'],
    ['When are you open?', 'We open in April and close for the winter in late fall. The calendar shows every night you can book.'],
    ['Is it good for kids?', 'Yes, with a heads-up: the lofts are up a staircase and a ladder. There’s a Pack ’n Play, children’s dishes, and toys.'],
    ['Do you allow parties or smoking?', 'No events or parties, and no smoking anywhere on the property.'],
    ['How do I get in?', 'Self check-in. We send the address and entry details before you arrive.'],
  ],

  houseRules: [
    'Check-in after 3 PM, check-out by 10 AM',
    'Up to 5 guests; the person booking must be 18 or older',
    'Up to 2 dogs, with a pet fee',
    'No smoking, events, or parties',
    'Before you go: gather towels, take out trash and food, turn off the fireplace, stove and lights, and lock up',
  ],
};

// Flat photo list: featured photos first, then everything else in gallery order.
const all = module.exports.galleryGroups.flatMap((g) => g.photos);
const byName = (n) => all.find((p) => p.src === `/img/${n}.webp`);
const featured = module.exports.featured.map(byName).filter(Boolean);
module.exports.gallery = [...featured, ...all.filter((p) => !featured.includes(p))];
