const build = require('./package.json').build;

function requiredEnvironmentValue(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required Azure signing setting: ${name}`);
  }
  return value;
}

module.exports = {
  ...build,
  win: {
    ...build.win,
    azureSignOptions: {
      endpoint: requiredEnvironmentValue('AZURE_TRUSTED_SIGNING_ENDPOINT'),
      codeSigningAccountName: requiredEnvironmentValue('AZURE_TRUSTED_SIGNING_ACCOUNT_NAME'),
      certificateProfileName: requiredEnvironmentValue('AZURE_TRUSTED_SIGNING_PROFILE_NAME'),
      publisherName: requiredEnvironmentValue('WINDOWS_PUBLISHER_NAME'),
      fileDigest: 'SHA256',
      timestampRfc3161: 'http://timestamp.acs.microsoft.com',
      timestampDigest: 'SHA256'
    }
  }
};
