/* iCloud settings. While container and token are empty, the closet is kept on each device only.
   README.md explains where to get these two values. */
window.CLOSET_CONFIG = {
  container: '',               // for example 'iCloud.com.yourname.closet'
  token: '',                   // the API token from CloudKit Console
  environment: 'development',  // change to 'production' after you deploy the schema
};
