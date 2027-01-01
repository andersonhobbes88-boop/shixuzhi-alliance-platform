/** @type {import('stylelint').Config} */
export default {
  extends: 'stylelint-config-standard',
  rules: {
    'at-rule-no-unknown': [
      true,
      {
        ignoreAtRules: ['tailwind', 'apply', 'layer', 'theme', 'custom-variant'],
      },
    ],
    // Preserve WebKit and Firefox fallbacks already used by the mobile storefront.
    'property-no-vendor-prefix': [true, {ignoreProperties: ['appearance','user-select','background-clip','backdrop-filter']}],
    'selector-not-notation': 'simple',
    'hue-degree-notation': null,
    'import-notation': null,
    'lightness-notation': null,
    'rule-empty-line-before': null,
    'value-keyword-case': null,
  },
};
