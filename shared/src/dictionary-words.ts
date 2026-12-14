/**
 * Drawable words in semantic blocks of 16. Contract decoys are picked inside a block,
 * so every block must hold 16 words that are easy to confuse with each other.
 * Level 1 is everyday, level 2 is harder. Underscores stand for spaces.
 */
export const PACKS = ["animals", "food", "home", "nature", "travel", "body", "play", "fantasy"] as const;
export type Pack = (typeof PACKS)[number];

export const BLOCKS: readonly (readonly [Pack, 1 | 2, string])[] = [
  ["animals", 1, "dog cat horse cow pig sheep goat rabbit mouse hamster donkey duck chicken rooster turkey goose"],
  ["animals", 1, "lion tiger bear wolf fox deer elephant giraffe zebra monkey gorilla panda koala kangaroo camel rhino"],
  ["animals", 1, "fish shark whale dolphin octopus squid jellyfish starfish crab lobster shrimp seahorse seal walrus turtle stingray"],
  ["animals", 1, "bird owl eagle parrot penguin flamingo swan peacock pelican toucan ostrich crow pigeon woodpecker hummingbird vulture"],
  ["animals", 1, "bee ant butterfly spider ladybug snail worm caterpillar dragonfly mosquito fly grasshopper beetle scorpion moth centipede"],
  ["animals", 2, "snake frog lizard crocodile chameleon iguana toad tadpole newt salamander cobra gecko tortoise python alligator axolotl"],
  ["animals", 2, "squirrel hedgehog raccoon skunk beaver otter badger mole bat sloth armadillo anteater porcupine platypus meerkat hyena"],
  ["animals", 2, "moose bison yak llama alpaca reindeer antelope warthog hippo cheetah leopard panther jaguar lynx orangutan lemur"],

  ["food", 1, "apple banana orange grapes strawberry cherry pear peach lemon watermelon pineapple mango kiwi coconut plum melon"],
  ["food", 1, "carrot potato tomato onion corn pumpkin broccoli mushroom pepper cucumber lettuce cabbage eggplant garlic radish peas"],
  ["food", 1, "pizza burger hotdog sandwich taco burrito sushi spaghetti noodles soup salad fries pancake waffle omelette dumpling"],
  ["food", 1, "cake cupcake cookie donut pie ice_cream lollipop candy chocolate pudding muffin croissant brownie popsicle marshmallow gingerbread"],
  ["food", 2, "bread cheese egg butter milk honey jam yogurt bacon sausage steak drumstick rice pretzel bagel baguette"],
  ["food", 2, "coffee tea juice smoothie milkshake lemonade soda teapot mug wine_glass cocktail straw kettle thermos pitcher goblet"],

  ["home", 1, "chair table bed sofa lamp mirror clock window door stairs shelf bookcase curtain rug pillow drawer"],
  ["home", 1, "fork spoon knife plate bowl cup pan pot oven fridge toaster blender microwave whisk ladle spatula"],
  ["home", 1, "book pencil pen scissors ruler eraser stapler paperclip glue crayon notebook envelope calculator globe backpack paintbrush"],
  ["home", 1, "phone computer keyboard television radio camera headphones speaker printer battery plug flashlight remote joystick microphone laptop"],
  ["home", 2, "hammer saw screwdriver wrench drill nail screw axe shovel rake ladder pliers paint_roller wheelbarrow chisel anvil"],
  ["home", 2, "toothbrush soap towel bathtub shower toilet sink comb razor sponge bucket broom mop vacuum iron washing_machine"],
  ["home", 2, "key lock candle vase basket box bottle jar umbrella suitcase wallet purse magnet compass hourglass telescope"],
  ["home", 2, "needle thread button zipper yarn safety_pin hanger clothes_peg sewing_machine thimble ribbon bow tape hook chain rope"],

  ["nature", 1, "sun moon star cloud rain snow lightning rainbow tornado fog wind snowflake snowman icicle puddle sunset"],
  ["nature", 1, "tree flower leaf grass bush cactus palm_tree rose tulip sunflower daisy pine_tree log stump acorn seed"],
  ["nature", 1, "mountain volcano river lake ocean island beach desert forest cave waterfall cliff hill valley glacier swamp"],
  ["nature", 2, "planet comet meteor galaxy eclipse earth saturn crater asteroid constellation satellite orbit sunrise aurora black_hole shooting_star"],
  ["nature", 2, "fire smoke wave bubble shell pearl rock crystal diamond sand mud ice feather nest web honeycomb"],
  ["nature", 2, "bamboo ivy fern moss vine root branch thorn pinecone clover dandelion lily orchid lotus wheat reed"],

  ["travel", 1, "car bus truck train bicycle motorcycle scooter taxi ambulance fire_truck police_car tractor van jeep limousine tram"],
  ["travel", 1, "airplane helicopter rocket boat ship submarine canoe sailboat hot_air_balloon parachute glider yacht raft ferry blimp kayak"],
  ["travel", 1, "house castle church school hospital lighthouse windmill barn tent igloo skyscraper factory hut cabin pyramid temple"],
  ["travel", 2, "bridge tunnel road fountain statue tower fence gate well dam pier bench streetlight traffic_light mailbox signpost"],
  ["travel", 2, "anchor wheel tire engine steering_wheel seatbelt helmet oar propeller sail map ticket passport luggage gas_pump parking_meter"],
  ["travel", 2, "museum library stadium airport station market bakery bank hotel zoo circus farm playground cinema restaurant aquarium"],

  ["body", 1, "eye ear nose mouth tooth tongue hand foot finger thumb arm leg knee elbow hair beard"],
  ["body", 1, "hat cap shirt pants dress skirt shorts jacket coat sweater sock shoe boot sandal glove scarf"],
  ["body", 1, "glasses sunglasses watch ring necklace earring bracelet crown tie bow_tie belt mask apron cape slipper mitten"],
  ["body", 2, "heart brain skull bone lungs muscle fingerprint mustache eyebrow lips chin shoulder stomach tears footprint skeleton"],
  ["body", 2, "doctor nurse chef farmer firefighter police_officer teacher painter pilot sailor soldier king queen clown cowboy astronaut"],
  ["body", 2, "sleeping running jumping swimming dancing singing crying laughing eating drinking reading writing climbing fishing waving sneezing"],

  ["play", 1, "football basketball baseball tennis_racket golf_club bowling hockey_stick volleyball boxing_glove skateboard surfboard skis ice_skate dumbbell whistle trophy"],
  ["play", 1, "guitar piano drum violin trumpet flute harp saxophone accordion banjo xylophone tambourine harmonica cello maracas bagpipes"],
  ["play", 1, "kite ball doll teddy_bear yo-yo robot puzzle dice domino marble spinning_top slide swing seesaw sandcastle jump_rope"],
  ["play", 2, "chess_pawn playing_card dartboard bow_and_arrow slingshot boomerang frisbee trampoline medal target net goalpost stopwatch scoreboard roller_skate snowboard"],
  ["play", 2, "balloon present party_hat fireworks confetti candle_holder banner pinata birthday_cake disco_ball carousel ferris_wheel roller_coaster popcorn magic_wand top_hat"],
  ["play", 2, "paint_palette easel sculpture photo_frame music_note film_reel clapperboard theatre_mask puppet spotlight stage origami pottery mosaic comic quill"],

  ["fantasy", 1, "dragon unicorn mermaid fairy witch wizard ghost vampire zombie mummy giant troll elf gnome goblin genie"],
  ["fantasy", 1, "alien ufo spaceship space_station moon_rover laser ray_gun jetpack cyborg time_machine portal meteorite space_helmet antenna launch_pad telescope_dome"],
  ["fantasy", 1, "pirate treasure_chest pirate_flag parrot_perch eye_patch hook_hand peg_leg cannon pirate_ship treasure_map gold_coin spyglass plank barrel cutlass desert_island"],
  ["fantasy", 2, "knight sword shield armor spear catapult drawbridge moat throne scepter dungeon lance banner_flag chariot helm torch"],
  ["fantasy", 2, "cauldron broomstick potion spell_book crystal_ball flying_carpet magic_lamp amulet rune wand_spark pointed_hat black_cat bat_wing spider_web tombstone pumpkin_lantern"],
  ["fantasy", 2, "phoenix griffin centaur minotaur cyclops yeti werewolf kraken pegasus sphinx hydra golem sea_serpent ogre gargoyle medusa"],
  ["fantasy", 2, "superhero villain ninja samurai detective spy explorer viking pharaoh gladiator jester princess prince monk caveman ballerina"],
  ["fantasy", 2, "steam_engine gear lever pulley spring light_bulb magnifying_glass thermometer scale test_tube microscope atom rocket_engine wind_turbine solar_panel drone"],
  ["food", 2, "almond peanut walnut cashew hazelnut pistachio chestnut bean lentil chickpea oat barley sunflower_seed coffee_bean peanut_butter nutcracker"],
  ["food", 2, "avocado papaya fig date pomegranate apricot blueberry raspberry blackberry lime grapefruit tangerine guava lychee cranberry dragon_fruit"],

  ["nature", 2, "earthquake hurricane flood avalanche drought lava geyser tsunami hailstone frost mist thunder blizzard whirlpool sandstorm landslide"],
  ["nature", 2, "oak willow maple birch redwood sapling hedge bonsai holly mistletoe bud petal sprout bouquet garden acorn_cap"],

  ["travel", 2, "sled wagon carriage rickshaw gondola cable_car monorail segway snowmobile jet_ski hovercraft bulldozer crane forklift cement_mixer golf_cart"],
  ["travel", 2, "kennel birdhouse greenhouse treehouse lighthouse_beam palace mosque pagoda clock_tower water_tower silo garage shed gazebo arch obelisk"],

  ["body", 2, "waistcoat hoodie pajamas swimsuit uniform raincoat overalls kimono poncho tutu turban beanie beret sombrero veil suspenders"],
  ["body", 2, "lipstick perfume hairbrush hairdryer nail_polish mascara curler barrette wig braid ponytail headband hairpin powder_puff lotion tweezers"],

  ["play", 2, "chessboard jigsaw card_house building_blocks toy_train toy_soldier rocking_horse jack-in-the-box water_pistol pinwheel marionette sandbox hula_hoop stilts pogo_stick snow_globe"],
  ["play", 2, "fishing_rod tent_peg campfire binoculars hiking_boot sleeping_bag lantern canteen marshmallow_stick hammock picnic_basket beach_ball sunscreen snorkel flipper life_ring"],
];
