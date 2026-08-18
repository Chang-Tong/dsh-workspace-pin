//#region src/index.js
/**
* dsh-workspace-pin node half.
*
* A pure browser-surface plugin: the empty apply exists so the package works
* as an ordinary cordis row (the loader imports this node half on the host);
* all behavior ships in the browser half (`exports["./client"]` →
* lib/client.js), discovered through the package.json `dsh.client`
* declaration.
*/
/** No host-side behavior for this surface plugin. */
function apply() {}
//#endregion
export { apply };
