export default {
  get command() {
    // eslint-disable-next-line no-throw-literal
    throw 'module getter failed';
  },
};
