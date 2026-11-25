import { registerRootComponent } from 'expo';

import './src/fieldCapture';
import App from './App';

// Include the Pretendard notice in the native asset bundle alongside the fonts.
require('./assets/fonts/OFL-Pretendard.txt');

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
