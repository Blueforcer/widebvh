/** Serves the folder of the library on http://localhost:8080. */
import { serve } from '../test/browser.mjs';
await serve(8080); console.log('http://localhost:8080/examples/forest/\nhttp://localhost:8080/examples/hello/\nhttp://localhost:8080/bench/');
