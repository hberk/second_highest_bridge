// Every game's solved deal libraries, Challenge and Training, registered at
// once. For the Cloudflare Worker (server/cf/src/grading.ts), which grades a
// shared board of any game, and the tests (test-setup.ts). The app never
// imports this: it loads a library only when its game's screen opens
// (dealLibraries.svelte.ts, REQUIREMENTS E2).
import solved from '$root/data/solved_deals.json';
import beltChallenge from '$root/data/belt_challenge_deals.json';
import beltedChallenge from '$root/data/belted_challenge_deals.json';
import training from '$root/data/training_deals.json';
import beltTraining from '$root/data/belt_training_deals.json';
import beltedTraining from '$root/data/belted_training_deals.json';
import { addChallengeDeals, type LibraryDeal } from './engine/challenge';
import { BELT, BELTED, SECOND_HIGHEST } from './engine/rulesets';
import { addTrainingDeals, type TrainingDeal } from './trainingDeals';

addChallengeDeals(SECOND_HIGHEST, solved.deals as LibraryDeal[]);
addChallengeDeals(BELT, beltChallenge.deals as LibraryDeal[]);
addChallengeDeals(BELTED, beltedChallenge.deals as LibraryDeal[]);
addTrainingDeals(SECOND_HIGHEST, training.deals as TrainingDeal[]);
addTrainingDeals(BELT, beltTraining.deals as TrainingDeal[]);
addTrainingDeals(BELTED, beltedTraining.deals as TrainingDeal[]);
