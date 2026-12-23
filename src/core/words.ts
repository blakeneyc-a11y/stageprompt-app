/** Word lists the grader and the practice helpers share. All lower case, straight apostrophes. */

const set = (s: string) => new Set(s.trim().split(/\s+/))

export const FILLERS = set('um umm uh uhh uhm er err erm ehm hm hmm mm mmm')
export const ARTICLES = set('a an the')
export const NEGATIVES = set('not no never none nobody nothing neither nor nowhere cannot')
export const PRONOUNS = set(`i me my mine myself you your yours yourself yourselves he him his himself she her hers herself it its itself
  we us our ours ourselves they them their theirs themselves who whom whose someone somebody something anyone anybody anything
  everyone everybody everything`)
/** Small words that carry little when dropped or added. */
export const SOFT = set('well oh ah just so really very quite then even ooh hey huh eh please okay like actually anyway')
export const FUNCTION = set(`and or but if because as than that this these those there here of to in on at by for from with without into onto
  up down out off over under about around through between before after against upon until till while during since though although whether
  is am are was were be been being do does did have has had having will would shall should can could may might must
  what which when where why how all any some each every both either such more most less least much many few other another only own same too also
  now ever always sometimes yes yeah yep yup nope nah hardly barely nearly scarcely almost let one`)

const CLOSED = [FILLERS, ARTICLES, NEGATIVES, PRONOUNS, SOFT, FUNCTION]
/** A word from a closed class: it is right, or it is a different word. No "sounds a bit like it" for these. */
export const isClosed = (w: string) => CLOSED.some(s => s.has(w))
export const isNegative = (w: string) => NEGATIVES.has(w) || w.endsWith("n't")

const groups = (s: string) => {
  const m = new Map<string, string>()
  for (const line of s.trim().split('\n')) for (const g of line.split(',')) {
    const ws = g.trim().split(/\s+/)
    if (ws.length > 1) for (const w of ws) m.set(w, ws[0])
  }
  return m
}

/** Same sound, or same word spelt two ways. Numerals stand for the number words, which are converted first. */
export const SAME = groups(`
there their theyre, to too 2, for 4 fore, your youre yore, its it's, whose who's, here hear, no know, knows nose noes, not knot, new knew gnu, by buy bye, be bee, in inn, so sew sow
some sum, 1 won, 8 ate, or ore oar, but butt, him hymn, would wood, which witch, where wear ware, whether weather, our hour, hours ours, all awl, been bin, do due dew, i eye aye, you ewe, we wee
than then, were we're, a eh, oh owe o, right write rite wright, wrote rote, red read, reed reede, lead led, see sea, sees seas seize, seen scene, seem seam, sent cent scent, cents scents sense, son sun, sons suns
son's sun's, meet meat mete, week weak, weeks weaks, way weigh whey, weight wait, waste waist, wail whale wale, wails whales, war wore, warn worn, wine whine, while wile, world whirled, wrap rap, wrapped rapt rapped, wring ring
rain reign rein, raise rays raze, real reel, road rode rowed, roll role, root route, rose rows roes, rough ruff, sail sale, sell cell, cellar seller, serial cereal, sight site cite, slay sleigh, sleight slight
soar sore, sole soul, stair stare, stairs stares, stake steak, stationary stationery, steal steel, straight strait, sweet suite, tail tale, tails tales, tea tee, team teem, tear tier, tears tiers, threw through thru
throne thrown, tide tied, time thyme, tire tyre, toe tow, told tolled, vain vein vane, vary very, vial vile, air heir ere, aisle isle i'll, aloud allowed, altar alter, ant aunt, arc ark, ball bawl, band banned
bare bear, base bass, beach beech, beat beet, bell belle, berry bury, berth birth, blew blue, board bored, boarder border, bold bowled, bolder boulder, bore boar, born borne, bough bow, boy buoy, brake break, bread bred
bridal bridle, broach brooch, capital capitol, cast caste, cause caws, ceiling sealing, chews choose, choir quire, chord cord cored, coarse course, complement compliment, core corps, council counsel, councillor counsellor counselor councilor, creak creek
crews cruise, days daze, dear deer, desert dessert, die dye, died dyed, dying dyeing, doe dough, dual duel, earn urn, faint feint, fair fare, fairy ferry, feat feet, find fined, fir fur, flair flare, flea flee, flew flu flue, flour flower
foul fowl, gate gait, gilt guilt, grate great, groan grown, guessed guest, hail hale, hair hare, hall haul, heal heel he'll, heard herd, heroin heroine, higher hire, hoarse horse, hole whole, holy wholly, idle idol, jam jamb, key quay
kernel colonel, knight night, knights nights, knead need kneed, knit nit, laid lade, lane lain, leak leek, lessen lesson, lie lye, loan lone, made maid, mail male, main mane, manner manor, marshal martial, medal meddle, metal mettle
mind mined, minor miner, missed mist, moan mown, moose mousse, morning mourning, muscle mussel, naval navel, none nun, one's once, pail pale, pain pane, pair pear pare, passed past, patience patients, pause paws, peace piece
peak peek pique, peal peel, pedal peddle, peer pier, plain plane, pleas please, plum plumb, pole poll, poor pour pore, pray prey, presence presents, principal principle, prince prints, profit prophet, rack wrack, right's rights
scull skull, shake sheikh, shear sheer, shoe shoo, shoot chute, side sighed, sink sync, slow sloe, staid stayed, stile style, storey story, sundae sunday, sword soared, tacks tax, taught taut tort, tents tense, tic tick, tucks tux
waive wave, we'll wheel, we've weave, we'd weed, they'd thayd, wet whet, wood's woods, yoke yolk, you'll yule, who'd hood, accept except, affect effect, formally formerly, ensure insure, access excess, lightning lightening, loose lose, dessert desert, breath breadth
okay ok k, miss ms, mister mr, missus mrs missis, doctor dr, saint st, professor prof, sergeant sgt, captain capt, etcetera etc, versus vs, dad's dads, mom mum, ma'am mam maam, mommy mummy, moms mums, mama momma mamma, papa poppa, yay yea, hurray hooray hurrah
hey hay, ha hah, haha hahaha, ah aah ahh, oo ooh, shh sh, argh aargh agh, ow ouch, whoa woah wo, mhm mmhm mmhmm uhhuh mhmm, gray grey, check cheque, curb kerb, plow plough, draft draught, program programme, jewelry jewellery, pajamas pyjamas
theater theatre, center centre, centers centres, theaters theatres, meter metre, meters metres, liter litre, fiber fibre, somber sombre, specter spectre, luster lustre, caliber calibre, skeptical sceptical, skeptic sceptic, mustache moustache, cozy cosy, jail gaol, license licence
defense defence, offense offence, pretense pretence, practice practise, judgment judgement, aging ageing, maneuver manoeuvre, donut doughnut, whiskey whisky, yogurt yoghurt, catalog catalogue, dialog dialogue, learned learnt, dreamed dreamt, burned burnt, spelled spelt, leaped leapt
spoiled spoilt, smelled smelt, aluminum aluminium, ax axe, story's stories storeys, tyres tires, aeroplanes airplanes, doughnuts donuts, programmes programs, practised practiced, practising practicing, practises practices, draughts drafts, draughty drafty, cheques checks, gaoler jailer, ploughed plowed, ploughing plowing, mouldy moldy, moulds molds, moustaches mustaches, licences licenses, offences offenses, defences defenses, pretences pretenses, sulphur sulfur, woollen woolen, instalment installment, instalments installments, fulfilment fulfillment, manoeuvres maneuvers, litres liters, kilometre kilometer, kilometres kilometers, centimetre centimeter, centimetres centimeters, omelette omelet, afterwards afterward, towards toward, inquire enquire, inquiry enquiry, inquiries enquiries, forwards forward, airplane aeroplane, math maths, artifact artefact, mold mould, molt moult, smolder smoulder, wooly woolly, acknowledgment acknowledgement, enroll enrol, fulfill fulfil, skillful skilful, willful wilful
goodbye goodby, hello hallo hullo, catherine katherine kathryn, jon john, steven stephen, sara sarah, ann anne, marc mark, erik eric, geoff jeff, philip phillip, brian bryan, allan alan allen, lewis louis, claire clare, lynn lynne, teresa theresa, carl karl, nicolas nicholas, isabel isobel
`)

/** Different small words a recogniser mixes up in running speech. Shown, but hardly marked down. */
const NEAR = `a/an and/an and/in and/n of/off our/are this/these who/whom them/him's women/woman men/man round/around toward/towards anyway/anyways
  while/whilst among/amongst uh/oh uh/ah ah/oh oh/ooh ha/huh have/of ma'am/mom ma'am/mum`.trim().split(/\s+/).flatMap(p => { const [a, b] = p.split('/'); return [`${a} ${b}`, `${b} ${a}`] })
export const NEAR_PAIRS = new Set(NEAR)

/** Interchangeable in life, but not what is written. */
export const SWAPS = groups('yes yeah yep yup, no nope nah, till until \'til, hi hello, thanks thankyou, father dad, mother mom, although though, everybody everyone, somebody someone, anybody anyone')

/** How it is written when an accent is on the page → what a recogniser types. */
export const CASUAL = new Map(Object.entries({
  "'em": 'them', "'cause": 'because', cause: 'because', cuz: 'because', coz: 'because', cos: 'because', "'cos": 'because', "'bout": 'about', "'til": 'till', "'till": 'till',
  "'round": 'around', "ol'": 'old', "an'": 'and', "'n'": 'and', "'n": 'and', "n'": 'and', "o'": 'of', "wi'": 'with', ya: 'you', yer: 'your', "'er": 'her', "'im": 'him', "'e": 'he',
  "'is": 'his', "'ave": 'have', "'ere": 'here', "'nother": 'another', "'course": 'course', "'kay": 'okay', "'fraid": 'afraid', "'scuse": 'excuse', "s'pose": 'suppose', "t'": 'the', "th'": 'the',
  ye: 'you', yous: 'you', youse: 'you', naw: 'no', fer: 'for', git: 'get', jus: 'just', tole: 'told', fella: 'fellow', feller: 'fellow', ole: 'old', lil: 'little', "li'l": 'little', probly: 'probably', "prob'ly": 'probably',
  da: 'the', dat: 'that', dis: 'this', dem: 'them', dese: 'these', dose: 'those', dere: 'there', nothin: 'nothing', somethin: 'something', wot: 'what', wos: 'was', "'spect": 'expect', "'spose": 'suppose', "'ow's": "how's", "'e's": "he's",
  "cain't": "can't", cannae: "can't", didnae: "didn't", dinnae: "don't", dinna: "don't", willnae: "won't", wasnae: "wasn't", couldnae: "couldn't", wouldnae: "wouldn't", isnae: "isn't", havenae: "haven't", hasnae: "hasn't", doesnae: "doesn't",
  shoulda: "should've", coulda: "could've", woulda: "would've", musta: "must've", mighta: "might've",
  ssh: 'shh', sshh: 'shh', hmph: 'humph', humph: 'hmph', phew: 'whew', whew: 'phew', aw: 'aww', aww: 'aw', jeez: 'geez', geez: 'jeez', oops: 'whoops', whoops: 'oops',
  "g'night": 'goodnight', "g'bye": 'goodbye', "jus'": 'just', yeh: 'yeah', "ta'en": 'taken', "'gainst": 'against', "'twixt": 'betwixt', "'neath": 'beneath', "'mongst": 'amongst', "'pon": 'upon', "'tween": 'between',
}))

/** (No prototype on these lookups: "constructor" is a word too.)
 * One token that stands for several words. Loose spellings: a recogniser usually types them out in full. */
export const LOOSE: Record<string, string[]> = { __proto__: null as never,
  gonna: ['going to'], wanna: ['want to', 'want a'], gotta: ['got to', 'have got to', 'got a'], gimme: ['give me'], lemme: ['let me'], kinda: ['kind of'], sorta: ['sort of'],
  outta: ['out of'], dunno: ['do not know', 'i do not know'], "y'all": ['you all'], coulda: ['could have'], shoulda: ['should have'], woulda: ['would have'], musta: ['must have'], hafta: ['have to'],
  "c'mon": ['come on'], "d'you": ['do you'], "d'ya": ['do you'], whatcha: ['what are you', 'what do you'], gotcha: ['got you'], innit: ['is not it'], lotta: ['lot of'], lotsa: ['lots of'], betcha: ['bet you'], "more'n": ['more than'],
  "g'night": ['good night', 'goodnight'], "g'bye": ['good bye', 'goodbye'], "y'know": ['you know'], "c'mere": ['come here'], dammit: ['damn it'], goddammit: ['god damn it'], whaddya: ['what do you'], didja: ['did you'], dontcha: ['do not you'], wouldja: ['would you'], couldja: ['could you'], "i'th'": ['in the'], "o'th'": ['of the'], "is't": ['is it'], "was't": ['was it'], "to't": ['to it'], "for't": ['for it'], "on't": ['on it', 'of it'],
  usedta: ['used to'], oughta: ['ought to'], helluva: ['hell of a'], alotta: ['a lot of'], tryna: ['trying to'],
}
export const CONTRACTED: Record<string, string[]> = { __proto__: null as never,
  "won't": ['will not'], "can't": ['can not'], cannot: ['can not'], "shan't": ['shall not'], "ain't": ['is not', 'am not', 'are not', 'has not', 'have not'],
  "let's": ['let us'], "'tis": ['it is'], "'twas": ['it was'], "'twere": ['it were'], "'twill": ['it will'], "'tisn't": ['it is not'], "o'clock": ['of the clock'],
}
export const SUFFIXES: [string, string[]][] = [["n't", ['not']], ["'m", ['am']], ["'re", ['are']], ["'ve", ['have', 'of']], ["'ll", ['will', 'shall']], ["'d", ['had', 'would', 'did']], ["'s", ['is', 'has']]]

/** Contractions whose bare spelling is not a word of its own, so a lost apostrophe can be put back. */
export const BARE = new Map(`don't doesn't didn't isn't aren't wasn't weren't hasn't haven't hadn't couldn't wouldn't shouldn't mustn't needn't mightn't ain't can't won't shan't
  i'm i've you've they've we've you'd they'd you'll they'll that's there's what's where's how's he's she's could've would've should've must've might've they're c'mon`.split(/\s+/).map(w => [w.replace(/'/g, ''), w]))

/** Near in sound, far in meaning, and capitalised, so they must not pass for misheard names. */
export const CALENDAR = set('monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december')
/** What a recogniser may shorten. */
export const SHORT: Record<string, string[]> = { __proto__: null as never, ft: ['foot', 'feet'], lb: ['pound', 'pounds'], lbs: ['pounds', 'pound'], oz: ['ounce', 'ounces'], km: ['kilometres', 'kilometers', 'kilometre'], min: ['minutes', 'minute'], hrs: ['hours'] }
