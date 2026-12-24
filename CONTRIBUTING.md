# Contributing

Bug reports and small fixes are welcome. For a new feature, open an issue first so we can agree on it before you spend time on it.

You need Windows 10 or 11 and Node 22.12 or newer.

```
npm install
npm start
```

Before you send a pull request, run the same checks GitHub runs:

```
npm run lint
npm test
npm run test:app
```

`test:app` opens the real app with a throwaway data folder and a fake Claude, so it doesn't use your account or your history. Windows will appear and disappear while it runs. Leave the mouse alone until it finishes.

Keep each pull request to one change, and add a test if you fix a bug.
