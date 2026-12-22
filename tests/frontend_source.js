const fs = require('fs');
const path = require('path');

const staticRoot = path.join(__dirname, '../src/main/resources/static');
const files = [
    'index.html',
    'css/base.css',
    'styles.css',
    'css/history-editor.css',
    'js/state.js',
    'js/api.js',
    'js/persistence.js',
    'js/settings.js',
    'js/workout.js',
    'js/progression-choice.js',
    'js/workout-sets.js',
    'js/timer.js',
    'js/workout-completion.js',
    'js/progression.js',
    'js/history.js',
    'js/settings-save.js',
    'js/calendar.js',
    'js/history-editor.js',
    'js/bootstrap.js',
];

module.exports = files
    .map(file => fs.readFileSync(path.join(staticRoot, file), 'utf8'))
    .join('\n');
