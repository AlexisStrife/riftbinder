/* The address of your store relay (relay/worker.js), without a slash at the end. Empty hides Stores.
   The same address must be in connect-src in index.html. */
const RELAY = 'https://riftbinder-relay.alexisstrife.workers.dev';

/* Paste your two Firebase values between the quotes to switch on accounts and sync.
   They identify the project and are safe to publish: the database rules protect the data. */
const FIREBASE = {
  apiKey: 'AIzaSyDr7EzT8s53qwacIX3N1A6OWSezl0lYi20',
  projectId: 'riftbinder-ab7fb',
  newAccounts: false // sign-ups are also blocked in Firebase itself; this only hides the button
};
