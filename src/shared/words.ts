/**
 * 易记单词表：匿名页「易记单词」样式拼地址用（如 amber-falcon-07）。
 * 挑词的规矩：全小写英文、4 到 7 个字母；常见、好拼、好念；不收脏话、宗教政治、暴力毒品、品牌名，
 * 也不收拼法有两种的词（harbor / harbour 这类）和容易写混的同音词。
 * 要增删词改这里就行，改完跑一遍 words.test.ts（查格式、重复、保留前缀）。
 */
const WORD_GROUPS = [
  // 兽
  `badger bison bobcat buffalo camel cheetah coyote dingo dolphin donkey ermine ferret gazelle gerbil gibbon
  giraffe gopher gorilla hamster hyena ibex impala jackal koala lemur lemming leopard lynx llama manatee
  marmot meerkat mink monkey moose mouse narwhal ocelot okapi orca otter panda panther possum rabbit raccoon
  rhino seal serval sloth stoat tapir tiger walrus weasel whale wombat zebra alpaca kitten puppy pony foal
  fawn lamb goat bear wolf lion deer hare vole shrew pika civet genet bongo eland kudu oryx saiga
  tamarin loris numbat quokka dugong caracal baboon macaque langur boar`,
  // 鸟
  `avocet bulbul bunting buzzard canary condor coot crane crow curlew dove dunlin eagle egret falcon finch
  gannet goose goshawk grebe grouse gull harrier hawk heron hoopoe ibis jackdaw kestrel kite lark
  loon macaw magpie mallard martin merlin oriole osprey ostrich parrot pelican penguin pigeon pipit
  plover puffin quail raven robin rook snipe sparrow stork swallow swan swift tanager teal tern thrush
  toucan weaver wren budgie rhea duck kiwi rooster bittern lapwing siskin linnet towhee junco vireo warbler
  cuckoo waxwing redwing skylark`,
  // 水里的
  `anchovy barbel betta carp clam conch crab dace goby grouper guppy haddock halibut herring krill
  limpet lobster marlin minnow mullet mussel octopus oyster perch pike prawn salmon sardine scallop shark
  shrimp skate snapper squid tetra trout tuna turtle urchin tench chub cuttle plaice turbot bream
  smelt sponge kelp algae`,
  // 虫和爬行的
  `beetle cicada cricket firefly ladybug mantis monarch moth katydid caddis snail gecko iguana
  lizard skink newt toad frog anole tadpole`,
  // 草木瓜果菜
  `alder almond apricot aspen bamboo banyan basil beech berry birch bramble bracken cacao cashew cedar
  cherry citron clover cypress daisy damson elder fennel fern ginger grape guava hazel heather hickory iris
  jasmine juniper larch lemon lilac lily linden lotus mallow mango maple melon mint moss myrtle nutmeg
  olive orchid papaya peach pear pecan peony pine plum poplar quince quinoa reed rowan saffron sage
  sequoia sorrel spruce sumac thistle thyme tulip vanilla violet walnut willow yarrow barley wheat maize
  millet oats clove chive dill rose redwood dahlia azalea freesia lupine pansy zinnia begonia mimosa
  petunia verbena acacia baobab banana coconut pomelo lychee kumquat pumpkin squash carrot radish turnip
  beet celery lettuce spinach cabbage tomato potato onion garlic pepper paprika oregano parsley chicory
  endive`,
  // 山水天气
  `aurora autumn beach breeze brook canyon canopy cascade cavern cliff cloud comet cosmos cove crag
  creek crest crystal delta desert dawn dune dusk eclipse ember fjord field flame frost galaxy gale geyser
  glacier glade grove gust haze heath hill iceberg isle island knoll lagoon lake meadow meteor mist
  mesa moon mound nebula oasis ocean orbit pebble planet plateau pond prairie rain rainbow rapids reef
  ridge river shore snow solar spring star storm stream summit sunrise sunset thunder tide trail tundra
  valley wave wind winter zenith zephyr summer terrain orchard garden forest woods thicket equinox inlet
  estuary bluff gorge gully ravine volcano stone boulder dewdrop sunbeam dewy mossy foggy cloudy`,
  // 宝石金属矿物
  `agate amber beryl bronze carbon cobalt copper coral diamond emerald flint garnet granite helium iron jade
  jasper lithium marble nickel onyx opal pearl quartz ruby silver slate steel topaz zircon zinc basalt
  cinder neon argon boron gravel sand clay chalk ivory ebony pewter gold peridot citrine`,
  // 颜色
  `azure beige blue brown crimson cyan denim green indigo maroon mauve orange pink purple russet sable
  scarlet sepia sienna tawny yellow magenta mustard aqua navy lime rust honey`,
  // 吃的喝的
  `bagel bread brownie butter candy caramel cheese cocoa coffee cookie cream cupcake curry custard
  fudge gelato juice latte lentil mocha muffin noodle nougat pancake pasta peanut picnic pizza
  popcorn pretzel pudding raisin ramen rice salad scone snack sorbet soup stew sugar sundae taco tapas
  toast toffee tofu truffle waffle spice sauce biscuit cereal granola harvest pastry syrup nectar
  milk bean soda burger salsa falafel hummus risotto ravioli udon miso kimchi bento mochi matcha chai crepe
  brioche pita naan`,
  // 东西和地方
  `anchor atlas attic barn basket beacon bell bridge brush bucket button cabin camera candle canvas castle
  cellar chime clock compass cottage diary easel fence ferry folder gadget gallery gate globe guitar helm
  journal kayak kettle ladder lamp lantern lens library lodge market marker mast mirror museum needle
  paddle palace parcel path pencil piano pier pillow plaza pocket porch raft ribbon rocket rudder saddle
  sail shovel signal spoon stamp studio tent ticket torch tower trumpet tunnel violin wagon wharf
  wheel whistle window banjo bugle cello drum fiddle flute harp organ village hamlet avenue alley lane
  street square manor cinema dock keel pixel robot gizmo token radio relay prism quilt blanket hammock
  teapot bottle barrel crate satchel wallet parasol sandal mitten scarf beanie jacket thimble bobbin
  spindle loom anvil chisel mallet wrench hammer`,
  // 性格和样子
  `agile ample brave bright brisk calm candid clever cosmic crisp curious dandy dapper eager early easy
  elegant fancy fresh gentle giant glad golden grand happy hardy honest humble jolly keen kind lively
  lucky lunar mellow merry mighty modest nifty noble patient playful plucky polite proud quick quiet
  radiant rapid ready royal rustic serene shiny silent silky simple sleek smart smooth snappy solid spry
  steady stellar sturdy sunny super tender tidy tiny trusty upbeat vivid warm wild wise witty zesty
  zippy cheery chipper dainty daring deft earnest fond frank gleeful hearty jaunty jovial joyful lithe
  loyal mild neat nimble placid plush pure rosy savvy sharp sublime sweet vast velvet vibrant wavy zany
  breezy bubbly bouncy chirpy crafty dreamy fluffy frosty funky gusty jazzy lofty misty rocky sandy shady
  silvery sleepy snowy spicy stormy sugary tasty windy woolly toasty crispy creamy buttery groovy`,
  // 动作
  `bloom blossom bounce climb dance drift float flutter frolic glide gleam glimmer glisten glow hover hike
  journey jump leap meander ramble ripple roam shimmer shine soar sparkle splash sprout stroll swirl trek
  twirl twinkle voyage wander whirl wiggle wobble`,
  // 心情、星空、传说、行当
  `bliss charm cheer dream fable grace hope idea magic melody mirth music myth nova peace poem quest riddle
  saga spell story tale trust unity wonder wisdom legend rhyme verse lyric ballad chorus echo spark parade
  party circus puzzle origami saturn jupiter neptune pluto earth europa orion lyra vega sirius
  polaris quasar pulsar photon neutron quark atom plasma vector vertex matrix lumen kelvin joule
  newton gauss dragon phoenix griffin unicorn pegasus sphinx mermaid gnome wizard baker
  brewer carver farmer miller painter pilot potter sailor tailor writer artist singer dancer ranger scout
  mentor captain skipper voyager pioneer alpine arctic tropic coastal inland upland lowland seaside
  hilltop treetop dozen noon`,
];

export const WORDS: readonly string[] = WORD_GROUPS.join(" ").trim().split(/\s+/);
