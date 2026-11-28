export { Quota } from "./quota";

export default {
  fetch(): Response {
    return new Response(null, { status: 404 });
  },
};
