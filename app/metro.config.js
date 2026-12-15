const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// The template's Uniwind (Tailwind) wrapper was removed: the app styles with
// StyleSheet and theme/tokens only, and the package is not installed. Leaving
// it here broke release bundling (Step 11).

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
config.cacheStores = ({ FileStore }) => [new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', 'metro') })]

module.exports = config
