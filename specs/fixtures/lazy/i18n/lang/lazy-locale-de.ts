export default {
  // a vue-i18n message function - JSON cannot carry it, so this locale cannot use the endpoint
  home: () => 'Startseite',
  about: 'Über uns',
  greeting: ({ named }) => `Hallo ${named('user').name}`
}
