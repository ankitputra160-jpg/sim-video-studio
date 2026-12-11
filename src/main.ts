import './ui/styles.css';
import { StudioApp } from './ui/StudioApp';

const appRoot = document.getElementById('app');
if (!appRoot) {
  throw new Error('Missing #app root element');
}

new StudioApp(appRoot);
