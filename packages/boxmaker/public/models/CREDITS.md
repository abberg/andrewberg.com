# Model credits

The models come from several sources, listed by section below with their licences.

## SimReady

These come from NVIDIA SimReady Central and are licensed CC BY 4.0. They were converted to GLB, decimated and had their textures reduced. Most of the debris were re-packed with scripts/pack.mjs (gltfpack) from full-resolution Blender exports of the USD (scripts/convert_item.py with no face limit); bottle, die, egg, marble1 and wallclock keep their earlier versions, and the glove and arm are unchanged.

- Franka FR3 arm (fr3v2_1) and Franka hand: Franka Robotics GmbH, frankarobotics/simready-assets
- jack: projectsim/simready-assets @ 00df61f5, jack_in_the_box
- bottle: projectsim/simready-assets @ 246c7114, screw_cap_glass_bottle
- alarmclock: nvidia/simready-assets @ 653d91e1, measurement_clock_alarm_a01
- block: ALLSIDES/simready-scanned-objects @ 3c185b13, toy_block_6MPL7NVFVU
- marble1: nvidia/simready-assets @ 653d91e1, toy_marble_a03
- marble2: nvidia/simready-assets @ 653d91e1, toy_marble_a07
- mannequin: projectsim/simready-assets @ c980bea3, artist_mannequin
- figurine: ALLSIDES/simready-scanned-objects @ 9ca5832e, figurine_1F2FH7DEVB
- egg: nvidia/simready-assets @ 653d91e1, food_egg_chicken_b05
- teacup: nvidia/simready-assets @ 21b045a8, dishware_teaset_cup_ceramic_old_a01
- candle: nvidia/simready-assets @ 653d91e1, decor_candle_o01
- die: projectsim/simready-assets @ 00df61f5, die
- candleholder: ALLSIDES/simready-scanned-objects @ 7e659e18, candle_holder_SNKC75LXJM
- box: ALLSIDES/simready-scanned-objects @ efc7623f, box_X31S41389H
- spoon: projectsim/simready-assets @ 00df61f5, swivel_spoon
- wallclock: nvidia/simready-assets @ 21b045a8, decor_wallClock_a01
- glove (soft body, right glove of the pair, with a remeshed cage): nvidia/simready-assets @ 653d91e1, ppe_gloves_leather_a01

## Specimens

These are museum scans, not SimReady models. They were given a plain bone material. Both were packed from their source meshes with scripts/pack.mjs (gltfpack): the skull from its OBJ, the wing from its PLY via a full-resolution Blender export.

- ravenskull: Raven skull (Corvus corax, DUNUC 1715 & 1715/1), micro-CT scan, University of Dundee Museum Collections. CC0 1.0 Public Domain. https://sketchfab.com/3d-models/raven-skull-dc0ed4da5bce44d9a6609a18821c289d
- gullwing: Right wing skeleton of a common gull (KU Birds 67424), KUBI Ornithology Collection, University of Kansas Biodiversity Institute. Mesh by Jaimi Gray and Karina Riddell (oVert), MorphoSource media 000476291, ark:/87602/m4/476291. No Copyright – Non-Commercial Use Only (rightsstatements.org NoC-NC/1.0). Scanning and modelling were funded by oVert (NSF DBI-1701714). Cite as: Blackburn, D.C., et al. 2024. Increasing the impact of vertebrate scientific collections through 3D-imaging: the openVertebrate (oVert) Thematic Collections Network. BioScience 74: 169–186. https://doi.org/10.1093/biosci/biad120

## Smithsonian Open Access

CC0 1.0 (public domain) 3D scans from the Smithsonian Institution, packed with scripts/pack.mjs (gltfpack) from their downloads. They're in models/debris/.

- baseball: Baseball (NMAH). https://3d-api.si.edu/voyager/3d_package:81b195cd-322f-4da4-a515-db670e2babf8
- cowbell: Cowbell instrument (NMAH). https://3d-api.si.edu/voyager/3d_package:80c485f9-c7db-4d46-aa1c-a57565cd7baf
- beetknife: De la Fuente sugar beet knife (NMAH). https://3d-api.si.edu/voyager/3d_package:4dafe5d9-12fa-4aef-9805-653970f57b8d
- kylix: Kylix (CHNDM). https://collection.cooperhewitt.org/view/objects/asitem/id/147728
- arrowmaker: Old Arrow Maker (SAAM). https://americanart.si.edu/collections/search/artwork/?id=14630
- beetle: Psalidognathus superbus (NMNHENTO). http://n2t.net/ark:/65665/358771a69-87a1-4cb2-a8f1-46818f82ef29
- clam: Tridacna (Flodacna) squamosa (NMNHINV). http://n2t.net/ark:/65665/3c5411850-22ee-4670-a573-1665cae0ac41
- scallop: Mimachlamys senatoria crassicostata (NMNHINV). http://n2t.net/ark:/65665/3691495a3-8dbb-4829-9513-eeff81b87f76
- starshell: Astraea heliotropium (NMNHINV). http://n2t.net/ark:/65665/369d1a4ad-8e97-4e6a-b0ca-b7bf58d5b4a1
- megalodon: Carcharocles megalodon (NMNHPALEO). http://n2t.net/ark:/65665/3df1abf73-9545-44c4-8f5b-6301cc94e840
- sabretooth: Hoplophoneus primaevus latidens Thorpe (NMNHPALEO). http://n2t.net/ark:/65665/358470a41-8edd-486d-a373-0a249328fbf8
- mazecoral: Meandrina meandrites (NMNHINV). http://n2t.net/ark:/65665/3d960a85a-776e-49bd-8ac0-150a1ba46e75
- lacecoral: Stylaster sanguineus (NMNHINV). http://n2t.net/ark:/65665/3d759f0c8-7ca9-4a35-8ee1-f42d5db1e38f
- stegospike: Stegosaurus stenops Marsh, 1887, tail spike, USNM V 6531B (NMNHPALEO). Full-resolution OBJ. https://3d.si.edu/object/3d/stegosaurus-stenops-marsh-1887-b-tail-spike:49a64b98-2d21-4d9b-a1e0-b0360fcb9e2d
- sneakers: Sneakers worn by Julius "Dr. J" Erving and inscribed to Doc Stanley (NMAAHC 2015.115.1ab). Full-resolution OBJ. https://3d.si.edu/object/3d/sneakers-worn-julius-dr-j-erving-and-inscribed-doc-stanley:1ef555af-0990-4f50-a895-8802b060eeca
- bluecrab: Blue Crab (OCIO DPO 3D). The 150k low-resolution GLB, as the full-resolution OBJ has no texture. https://3d.si.edu/object/3d/blue-crab:b0bf6d44-af22-40dc-bd85-7d66255be4a7
- saxophone: Alto saxophone owned and played by Charlie Parker (NMAAHC 2019.10.1a-g). Full-resolution OBJ. https://3d.si.edu/object/3d/alto-saxophone-owned-and-played-charlie-parker:c7c58ff8-fd1f-4cf6-9813-6bca3cd0b8b3
- photoalbum: Photograph album owned by Emily Howland (NMAAHC 2017.30). Full-resolution OBJ. https://3d.si.edu/object/3d/photograph-album-owned-emily-howland:001a7e31-75e3-4b4e-9218-a8e7ee53a906
- greekslavehand: Life Cast of Left Forearm and Hand (fragment, study for "The Greek Slave"), Hiram Powers (SAAM). Full-resolution OBJ. https://3d.si.edu/object/3d/life-cast-left-forearm-and-hand-fragment-study-greek-slave:7f2659ba-2953-47a5-9358-921da9b0ce16
- lopha: Lopha cristagalli, cockscomb oyster (NMNHINV). Full-resolution OBJ. https://3d-api.si.edu/voyager/3d_package:9fee6d66-8ad5-49d4-b257-2409aa0397e9


## Sketchfab museum scans

CC0 1.0 (public domain) scans published on Sketchfab by museums and heritage projects, packed with scripts/pack.mjs (gltfpack) from their downloads. They're in models/debris/.

- silverbottle: Silver bottle with an engraving, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/8181fe0d848448849d668fd7d208804b
- perfumebottle: Carved perfume bottle, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/ce286225d5fd436d927099bcbca8ac40
- pocketwatch: Pocket chronometer watch, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/943e853db20f46f7a413be424b6158bc
- key: Metal Key, Northern Heritage Network. https://sketchfab.com/3d-models/0eb8a78a3c2c4b2fa946fcd5cc583011
- ring: Ring with rubies and pearls, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/5871ec8ba9974cc585b4e0e56c949d9f
- telegraphkey: Morse-Vail Telegraph Key, The Smithsonian Institution. https://sketchfab.com/3d-models/a5b108e3132d46b696c36310c2314ed8
- celestialglobe: Celestial globe, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/341fa8a777e94883841409438756f747
- browniecamera: Brownie Camera - Six-20 Model D., Galway3D_DH_AGe. https://sketchfab.com/3d-models/429492a7d89241b1b48ecf3a7edad1a6
- toyhorse: Romeins houten speelgoedpaardje uit Valkenburg, The National Museum of Antiquities (Rijksmuseum van Oudheden). https://sketchfab.com/3d-models/052370a42949479183c452a67297931e
- netsuke: Noh mask netsuke by Kōgetsu, Minneapolis Institute of Art. https://sketchfab.com/3d-models/64595ba23e57488985c40db7e67abc65
- scrimshaw: Carved Sperm Whale Tooth (Scrimshaw), Scottish Maritime Museum. https://sketchfab.com/3d-models/2fef9ab526434443bfc3eb7c12853c76
- easteregg: Hutsul Easter egg from Kosmac, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/94f34031cb3141eb88a1f7f9be309213
- humerus: Human Humerus Bone, Northern Heritage Network. https://sketchfab.com/3d-models/12744d7c36be47d8ad94f620a22d649c
- nautilus: Cephalopod: Nautilus pompilius (PRI 70573), Digital Atlas of Ancient Life. https://sketchfab.com/3d-models/ff2344351c384ee4be2adb73c22250e7
- herbarium: Pierandrea Matthiolus's Herbarium (Frankfurt, 1586; Museum of Pharmacy, Jagiellonian University Medical College, IKS 942), Virtual Museums of Małopolska. https://sketchfab.com/3d-models/bbc69e0e1f454c1cb682217379a238fb
- destirpium: Hieronymus Bock, De stirpium (Museum of Pharmacy, Jagiellonian University Medical College, IKS 3824), Virtual Museums of Małopolska. https://sketchfab.com/3d-models/d5e50aa7ec6442539955a5033053eaf2
- reliquary: Book-Shaped Reliquary, c. 1000 (1930.741), Cleveland Museum of Art. The 4k-texture GLB. https://sketchfab.com/3d-models/c54e6cbecf5e450d86052da35a86af6d

Third round, the same terms (CC0 1.0), each from its Sketchfab GLB download (4k textures where offered):

- tortoisebrooch: Tortoise brooch in bronze, viking age, Arkeologisk Museum - University of Stavanger. https://sketchfab.com/3d-models/a9ca07d4bce64c98ba3d5db49bcebf37
- romanjug: Roman, Bronze Jug, The Hunt Museum. https://sketchfab.com/3d-models/bc7fb82f750142d58602c779db467878
- palm: Palm, Northern Heritage Network. https://sketchfab.com/3d-models/43364ec102974c1cbe30918bf13cc0f7
- lulkapipe: Composite smoking pipe – “lulka”, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/b9d5862869bb477ea072172fdb4fea3c
- piper: Sculpture “Piper playing at the shrine”, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/7c88899f94a94340b9e5ac4a4ca8aa29
- lebesgamikos: Apulian Red-Figured Lebes Gamikos, The Hunt Museum. https://sketchfab.com/3d-models/447fdb1e91324d73aa801a3269c56233
- kontuszknob: Metal “kontusz” knob, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/b72f54c4723746e6a4d100c5492bc5fa
- silverknob: Silver “kontusz” knob, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/7e373d37eab54644a7b727d25a61c6fc
- brassknob: Brass “kontusz” knob, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/20f5aebe206643ca9562492d1c180503
- medallion: Medallion for a beadwork necklace, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/142d386fba0b419ead86627554e4e731
- dupondius: Dupondius d'Octave à la tête de bélier, Musée Saint-Raymond. https://sketchfab.com/3d-models/48e52062e37d4a6194a36f76f6eb959f
- floralbottle: Porcelain bottle with a floral medallion, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/13a84ee27e9d4bf2a6a3124053736023
- backgammon: Backgammon piece, Northern Heritage Network. https://sketchfab.com/3d-models/e163063f3849420c8f9585b4229d4961
- chesspiece: 078 Schachfigur / Chess piece, LWL-Archaeologie. https://sketchfab.com/3d-models/18955feca89840ac929d7146e453b527
- bonechessman: Chess piece, Northern Heritage Network. https://sketchfab.com/3d-models/e0cf80d89ed443f7943b0f79ef1e4463
- stonedie: Stone Dice, Northern Heritage Network. https://sketchfab.com/3d-models/520ba807f97a48e3bebedeb7f44e9bde
- gadulka: Gadulka, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/0435eb064a1d44f19d681c769e70b1c2
- waxseal: Wax seal of the imperial District Starost, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/ce2c938c6fb64af582d32eddd0aa211b
- cylinderseal: Mesopotamian Cylinder Seal, Minneapolis Institute of Art. https://sketchfab.com/3d-models/bb5cd29ea64141c09ad62d6bb79fecdd
- mayorsring: Ring of the Kraków's mayors, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/edeb47bc024148debcc63b58a5ca9289
- stagcandelabrum: Belleek Candelabrum, Stags Head, The Hunt Museum. https://sketchfab.com/3d-models/8dbf9f19998f4fbb902ca3ece37576f0
- ritualbell: 1992.118 Bronze Ritual Bell, Cleveland Museum of Art. https://sketchfab.com/3d-models/b487349bf0ff4690adebb301edeaa179
- pairofbells: Pair of bells, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/fd59ac589cd7446e85a9661d77367066
- fivecandlestick: Candlestick for five candles, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/922dbb78547c4c7291a1b8674761d71b
- swancandlestick: Candlestick of the so-called “Swan Set”, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/576b8819466a4775815379687602a788
- teapot: Teapot, Världskulturmuseerna. https://sketchfab.com/3d-models/d9dba4e568cc4f6786febf6dc1fef91d
- cupandsaucer: 1951.305 Cup and Saucer, Cleveland Museum of Art. https://sketchfab.com/3d-models/b054a8e4244b48efb15410e7a3997d32
- hydria: Hydria apothecary vase, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/7d6938c0c0b54b06a0210a982a73023e
- balustervase: Baluster vase, from a five-piece garniture, The Smithsonian Institution. https://sketchfab.com/3d-models/76a3f7bf75d049458dfaa48aa342e0b8
- chainbottle: Perfume bottle on a chain, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/3c8c9f26562c4653b0cf92ffcad7feef
- miniaturebottle: Perfume bottle with a floral miniature, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/16ad24d5697240ca80be6b3eeff49169
- perfumecasket: Casket with perfume bottles, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/f4fe51018fa5400eb28d3d704c2d0d51
- dragonjar: 1986.85 Jar with Dragon Design, Cleveland Museum of Art. https://sketchfab.com/3d-models/081f588b9ca24a0ea5ed79ee3d7bed47
- jaguarvessel: Guanacaste jaguar vessel, c. 1100-1200 CE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/6422726b447844a5bbacd6a00bbd0e3e
- ecorche: Anatomical figure – écorché, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/675678f1e3b3425dba685f5421f57cd4
- shengding: Shengding Food Vessel, around 575 BCE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/8f45c5ab58794f4faca0c242f89fdf22
- gui: Gui (Chinese food vessel), Minneapolis Institute of Art. https://sketchfab.com/3d-models/81983aad41fe4981b06dd2f26d98213c
- nautiluscup: 2023.154 Nautilus Cup, Cleveland Museum of Art. https://sketchfab.com/3d-models/5d2cdf81ab794999b0e05619fd57d861
- skullnetsuke: Ivory skull netsuke, Minneapolis Institute of Art. https://sketchfab.com/3d-models/2d6bcd8304c74a78af92c8819e71d13a
- syphilisskull: Skull showing treponemal disease (syphilis), Northern Heritage Network. https://sketchfab.com/3d-models/2692cc377baf4031b288aeaa58154bba
- hawkhood: Hood for a Hawk, The Hunt Museum. https://sketchfab.com/3d-models/f2da0e9ff0d0414082221046825c1d77
- bianhu: Bianhu wine vessel, 5th century BCE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/4ec3a01b3ee64562a9eeb3e098d4402e
- saltstalagmite: Salt stalagmite, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/997b65c1df8d4fc68ddc2cfc50252745
- halite: Halite crystals, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/4f4a474678f845f79cb0db63f08306fb
- dancingman: A toy - a dancing man, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/eda9b4f0017e4c60a0ccb2d93f95a598
- ragdoll: Rag doll – popka, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/ccb1f5791a7341ed85cb767bbddda2b3
- ommerschans: Zwaard van Ommerschans, The National Museum of Antiquities. https://sketchfab.com/3d-models/29dbfabec2814bf78d2846acd0c1852d
- rattle: Rattle, Fermanagh3D DH_AGE. https://sketchfab.com/3d-models/3f58af56c3dd48b6982f03e0d2098bd5
- clayrattle: Clay rattle, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/e95ff65ff4fe477b85667fdbe27e5272
- whistle: Whistle, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/7c66f8384efe4a9cb8e2aefc76db103a
- proportionalcompass: Proportional compass, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/4c5a3594dcd64828aa0e031d46d94bdc
- pocketsextant: Pocket sextant, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/45cf60e598904f26ac8c9f8401e711a7
- karlowiczcamera: Mieczysław Karłowicz’s camera, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/e6a0f386c62a4b5a932dac9b26dbbf2a
- zefircamera: Zefir Camera with Emitar lens, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/fa81f9275f544ad28cbf27fc256ce62e
- headlamp: Locomotive Headlamp, Scottish Maritime Museum. https://sketchfab.com/3d-models/f4f2e2d5cbda44ae8f059a267b459269
- safetylamp: Safety Flame Lamp from the Shale Oil Museum, Scottish Maritime Museum. https://sketchfab.com/3d-models/643da293172e4d84b504d3d99f8e0df8
- oillamp: 2023.104 Oil Lamp, Cleveland Museum of Art. https://sketchfab.com/3d-models/1946d782b9d949848f75b6b69efcedf7
- sundial: Equatorial sundial, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/98b148ffdc574b1a8e1eaab01b4821ce
- mantelclock: Mantel clock, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/12875262c8ae419a95e6f6ff083ded8b
- chiabox: Mr T Chia Box, The Cable Center. https://sketchfab.com/3d-models/1fdbaff8813f4b15a2206b0609ae7bcb
- fishvessel: Nasca fish vessel, c. 100 BCE - 600 CE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/477a3f81103c465faa5f3535538ea19f
- collectingbox: Collecting Box, The Hunt Museum. https://sketchfab.com/3d-models/6a63cd03af8b4e8abb05a8b5ecffabaf
- padlock: Pad Lock, Northern Heritage Network. https://sketchfab.com/3d-models/e262db68a6d74938b5477bf3d0bc3db5
- kacip: Areca nut scissors – kacip, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/de271b808cfe4e398b0c5770ff6603a0
- ivorycomb: 077 Doppelkamm aus Elfenbein / Ivory double comb, LWL-Archaeologie. https://sketchfab.com/3d-models/58fe8a8efb9246c89a7fb74d94a9919c
- bracelet: Bracelet, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/cdb70a7b487e460da563941e439f6980
- bracelet2: Bracelet No. 2, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/b1bcb5ff69b0458fa061c0c27bba607b
- glassbracelet: Glass bracelet, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/df033b1a123e4733907e9a11b9cff8d3
- facebead: Glass bead with faces, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/cc469ab858134d348f8b913fff65a4c0
- shellnecklace: Necklace, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/5b4b484e4cdd492faf3445b90e415ad3
- udjat: Udjat Eye of Ra, 1297-1185 BCE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/7300d219ed944585ace4b2509bef4f6e
- samishoe: Sami footwear, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/9c6a54450a6d4a74b83ff01568eaa9db
- shokinetsuke: Netsuke - Shoki capturing an oni, Minneapolis Institute of Art. https://sketchfab.com/3d-models/350423d0c7d045a7bd89b1814772399d
- purse: Purse, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/f60f796c34e64e6ba55320d40d07a690
- turtlenetsuke: Netsuke - Snake curled around a turtle, Minneapolis Institute of Art. https://sketchfab.com/3d-models/4c379e58642c471fad32406fe90c7cc4
- ratnetsuke: Netsuke - curled rat, Minneapolis Institute of Art. https://sketchfab.com/3d-models/eccf468de31a4cf2bdc8c88a7ab4a8da
- kappanetsuke: Netsuke - Kappa And Toad, Minneapolis Institute of Art. https://sketchfab.com/3d-models/745efca54e0244d48d2719516f8a6c7f
- snuffbottle: 1991.126 Snuff Bottle with European Figures, Cleveland Museum of Art. https://sketchfab.com/3d-models/4251487410334d168c7e1f6d8113c703
- carvedtooth: 1969.137 Carved Tooth, Cleveland Museum of Art. https://sketchfab.com/3d-models/c62af9e5a96b4a6e86f05e5bb05398e5
- antlerpendant: 1946.80 Figure with Deer Antlers Pendant, Cleveland Museum of Art. https://sketchfab.com/3d-models/bb5d1a75ed0e4068b9b965e4b6eb5945
- boneantler: Bone antler, Northern Heritage Network. https://sketchfab.com/3d-models/eae67643cace42b1802ebf8ee3712299
- axehead: Neolithic Ground and Polished Axehead, The Hunt Museum. https://sketchfab.com/3d-models/b630e2ecc44c472884823706d65d20c3
- cornearrings: Earrings with corn pendant, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/b805edc36ca64939aaaf734a69be690c
- jomon: Jomon figurine, Minneapolis Institute of Art. https://sketchfab.com/3d-models/6ebf8880ce7349798f9c1a983a3bdf3c
- weedevil: Wee Devil, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/b74edcb1c40e44e39c2fa6d099daa0db
- cuttysarkcat: Cat's head from the Cutty Sark, Scottish Maritime Museum. https://sketchfab.com/3d-models/3bb6e09e48384b849a04b60a1fc504ae
- hexiangu: 1976.60 Figure of Daoist Immortal He Xiangu, Cleveland Museum of Art. https://sketchfab.com/3d-models/5906d7cce06041729039423f36c974d5
- gardenseat: 1989.330 Miniature Garden Seat, Cleveland Museum of Art. https://sketchfab.com/3d-models/c11abb3e083947ef87adab9b3c763ff7
- courtesan: 1964.240 Courtesan with Heron and Squirrel, Cleveland Museum of Art. https://sketchfab.com/3d-models/806582ad8db74c2883db09ba3eaa30e2
- bidisc: Jade Bi Disc, 1100-771 BCE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/d763ec3d9b9c487fa1c6770ed80829cf
- autumnmountains: Traveling in Autumn Mountains, 17th-18th C CE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/70400885173944bd804a7400b3180d45
- owlzun: Owl 'Zun' wine vessel, 13th-12th century BCE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/ca77ae1351ca4b1c9a7d403e09e1c4af
- dingcenser: Ding censer with an openwork cover, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/1034cd8e4df5430cb874f012415a43b0
- griffinplate: 1967.34 Plate With Winged Griffin, Cleveland Museum of Art. https://sketchfab.com/3d-models/5802382f24eb490caacbcb0e1de3fb22
- vicarellogoblet: 1966.371 The Vicarello Goblet, Cleveland Museum of Art. https://sketchfab.com/3d-models/5228e6104c8141b899b36219521cade8
- kelch: 049 Kelch / Goblet, LWL-Archaeologie. https://sketchfab.com/3d-models/d95bf9b6f89e445ebf0625e26f79663b
- wloclawekcup: Włocławek cup, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/f5946ffda3a845a7a6445bbda0b4e09f
- raftcup: 1977.7 Raft Cup, Cleveland Museum of Art. https://sketchfab.com/3d-models/a254ffe2ee5f4512a034e666b5eee4bd
- schnabelkanne: Schnabelkanne, beak-spouted flagon, The Hunt Museum. https://sketchfab.com/3d-models/a4d92dcd462b4c5aabc7a61392632314
- highlanderknife: Knife, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/24943783d67445b2a7f07705011f351d
- bronzedagger: Bronze Dagger, 900-400 BCE, Minneapolis Institute of Art. https://sketchfab.com/3d-models/f29de0460b704b7182a1a5495e915a97
- trzos: Belt – “trzos”, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/08870fb357ba4102b5d182f4f1158d71
- calligraphybrush: Calligraphy brush, Minneapolis Institute of Art. https://sketchfab.com/3d-models/4fe77e63cd4947088ba9e9bdda3e0f73
- octafoilmirror: 1995.376 Octafoil-shaped Mirror Featuring Ci Fei, Cleveland Museum of Art. https://sketchfab.com/3d-models/399da740c8e844a6b998db53aaf511b6
- lacquerbox: Carved lacquer box, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/341500e6ceec44f4aea3db16c4fe000b
- guerlainbottle: Guerlain perfume bottle, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/6063930795ab4727b99a61d0bd773cdd
- inkwell: Commemorative inkwell, Virtual Museums of Małopolska. https://sketchfab.com/3d-models/645285f324d143de9251b369bd08f423

## Heirlooms

Modelled for this sketch from Count Zero's descriptions by scripts/model_heirlooms.py (textures drawn in the script): stopper, doll, fountainpen, perfboard, circuitgold1–3, cravat, halfspoon, claymarble, lace, biomonitor. They're in models/debris/.

The doll's head is a scan: "Doll head (AT-GM, STA-01293)" by Graz Museum, CC BY 4.0, https://sketchfab.com/3d-models/doll-head-at-gm-sta-01293-1f979f0a8ed840738c5f22f2ade6a41e. It was decimated and set on the modelled body by scripts/model_heirlooms.py.
