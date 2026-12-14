// Real-world size of each drifting object: its longest dimension in metres. The scans come in
// whatever units their museum used (millimetres, micrometres, arbitrary), so the swarm scales
// every model to this length rather than trusting the file. Estimates from the objects' records
// where they give dimensions, otherwise from what the thing is. Check them in lineup.html.
export const SIZES: Record<string, number> = {
  // SimReady
  jack: 0.15, // jack-in-the-box
  bottle: 0.24, // screw-cap glass bottle
  alarmclock: 0.17,
  block: 0.06, // toy block
  marble1: 0.025,
  marble2: 0.025,
  mannequin: 0.3, // artist's wooden mannequin
  figurine: 0.14,
  egg: 0.058,
  teacup: 0.11,
  candle: 0.15,
  die: 0.02,
  candleholder: 0.14,
  box: 0.21,
  spoon: 0.2,
  wallclock: 0.27,
  glove: 0.27,
  // Smithsonian
  baseball: 0.074,
  cowbell: 0.2,
  beetknife: 0.42,
  kylix: 0.24, // Greek drinking cup, handles included
  arrowmaker: 0.55, // Edmonia Lewis's marble, about 55 cm
  megalodon: 0.145,
  sabretooth: 0.19,
  clam: 0.28,
  scallop: 0.1,
  starshell: 0.11,
  mazecoral: 0.4,
  lacecoral: 0.17,
  beetle: 0.07,
  herbarium: 0.37, // Matthioli's herbal, Frankfurt 1586, the scan's own centimetres
  destirpium: 0.24, // Bock's De stirpium, the scan's own centimetres
  reliquary: 0.316, // Cleveland book-shaped reliquary, 31.6 x 24.4 x 7.5 cm
  stegospike: 0.37, // Stegosaurus tail spike, the scan's own metres
  sneakers: 0.36, // the pair side by side, each shoe 35.6 cm long
  bluecrab: 0.22, // across the claws
  saxophone: 0.68, // assembled
  photoalbum: 0.16, // closed, 15.9 x 13.3 x 7.3 cm
  greekslavehand: 0.315, // plaster life cast, 31.5 cm
  // Sketchfab
  silverbottle: 0.17,
  perfumebottle: 0.07,
  pocketwatch: 0.068, // with its bow
  key: 0.1,
  ring: 0.025,
  telegraphkey: 0.18,
  celestialglobe: 0.45, // table globe on its stand
  browniecamera: 0.12,
  toyhorse: 0.12,
  netsuke: 0.045,
  scrimshaw: 0.16,
  easteregg: 0.065,
  humerus: 0.32,
  nautilus: 0.18,
  // Heirlooms named in the book, modelled to size
  stopper: 0.06, // faceted crystal perfume stopper
  doll: 0.3, // armless, French porcelain face
  fountainpen: 0.14,
  perfboard: 0.1,
  circuitgold1: 0.12,
  circuitgold2: 0.09,
  circuitgold3: 0.07,
  cravat: 0.3, // crumpled
  halfspoon: 0.21,
  claymarble: 0.025,
  lace: 0.12,
  biomonitor: 0.095, // finger-length wrist bone with the shaft
  // The third round of museum scans: sizes from the museum records where they give one,
  // else the scan's own units where those read true, else an estimate.
  tortoisebrooch: 0.11, // est., typical oval brooch
  romanjug: 0.124, // scan's own cm
  palm: 0.12, // est.
  lulkapipe: 0.056, // record: 53 mm bowl, 56 mm stem
  piper: 1.17, // record
  lebesgamikos: 0.27, // scan's own dm
  kontuszknob: 0.04, // record
  silverknob: 0.042, // record
  brassknob: 0.048, // record
  medallion: 0.04, // record
  dupondius: 0.029, // est., typical dupondius
  floralbottle: 0.21, // scan's own m
  backgammon: 0.045, // est.
  chesspiece: 0.101, // record
  bonechessman: 0.045, // est.
  stonedie: 0.01, // record
  gadulka: 0.6, // record
  waxseal: 0.105, // record (seal with handle)
  cylinderseal: 0.03, // est., typical cylinder seal
  mayorsring: 0.023, // record
  stagcandelabrum: 0.41, // scan's own mm
  ritualbell: 0.226, // record
  pairofbells: 0.12, // record
  fivecandlestick: 0.46, // record
  swancandlestick: 0.3, // scan's own mm
  teapot: 0.2, // est.
  cupandsaucer: 0.136, // record
  hydria: 0.423, // record
  balustervase: 0.463, // record
  chainbottle: 0.14, // record (with chain)
  miniaturebottle: 0.16, // record
  perfumecasket: 0.117, // record
  dragonjar: 0.395, // record
  jaguarvessel: 0.368, // record
  ecorche: 0.47, // record (with plinth)
  shengding: 0.68, // record
  gui: 0.253, // record
  nautiluscup: 0.333, // record
  skullnetsuke: 0.04, // record
  syphilisskull: 0.19, // est., adult skull
  hawkhood: 0.09, // est.
  bianhu: 0.34, // record
  saltstalagmite: 0.26, // record
  halite: 0.29, // scan's own mm, record 10–35 cm
  dancingman: 0.19, // record
  ragdoll: 0.16, // record
  ommerschans: 0.68, // est., the bronze ceremonial blade is about 68 cm
  rattle: 0.12, // est.
  clayrattle: 0.048, // record
  whistle: 0.03, // record
  proportionalcompass: 0.355, // record
  pocketsextant: 0.13, // record
  karlowiczcamera: 0.27, // scan's own cm, open (record folded 23 cm)
  zefircamera: 0.121, // record
  headlamp: 0.372, // scan's own m
  safetylamp: 0.276, // scan's own m
  oillamp: 0.287, // record
  sundial: 0.115, // record
  mantelclock: 0.35, // record
  chiabox: 0.26, // scan's own mm
  fishvessel: 0.21, // record
  collectingbox: 0.2, // est.
  padlock: 0.08, // est.
  kacip: 0.17, // record
  ivorycomb: 0.071, // record
  bracelet: 0.075, // record
  bracelet2: 0.07, // est.
  glassbracelet: 0.07, // record
  facebead: 0.018, // record
  shellnecklace: 0.225, // record
  udjat: 0.044, // record
  samishoe: 0.34, // record
  shokinetsuke: 0.035, // record
  purse: 0.2, // est., the record gives the 99 cm strap
  turtlenetsuke: 0.0445, // record
  ratnetsuke: 0.038, // record
  kappanetsuke: 0.038, // record
  snuffbottle: 0.074, // record
  carvedtooth: 0.33, // record
  antlerpendant: 0.078, // record
  boneantler: 0.34, // scan's own cm
  axehead: 0.11, // est.
  cornearrings: 0.054, // scan's own mm
  jomon: 0.194, // record
  weedevil: 0.09, // record
  cuttysarkcat: 0.22, // scan's own cm
  hexiangu: 0.135, // record
  gardenseat: 0.044, // record
  courtesan: 0.162, // record
  bidisc: 0.289, // record
  autumnmountains: 0.21, // record
  owlzun: 0.311, // record
  dingcenser: 0.262, // record
  griffinplate: 0.32, // record
  vicarellogoblet: 0.122, // record
  kelch: 0.182, // record
  wloclawekcup: 0.138, // record
  raftcup: 0.16, // record
  schnabelkanne: 0.3, // est.
  highlanderknife: 0.305, // record
  bronzedagger: 0.464, // record
  trzos: 0.3, // est., the record gives the 100 cm belt
  calligraphybrush: 0.34, // record
  octafoilmirror: 0.172, // record
  lacquerbox: 0.285, // record
  guerlainbottle: 0.14, // record (case)
  inkwell: 0.063, // record
  lopha: 0.12, // est., Lopha cristagalli shell
  // Specimens
  ravenskull: 0.1,
  gullwing: 0.24, // the wing skeleton folded, as scanned
};
