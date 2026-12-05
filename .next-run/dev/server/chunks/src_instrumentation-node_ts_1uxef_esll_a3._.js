module.exports = [
"[project]/src/instrumentation-node.ts [instrumentation] (ecmascript, async loader)", ((__turbopack_context__) => {

__turbopack_context__.v((parentImport) => {
    return Promise.all([
  "server/chunks/[externals]_node_fs_1ikqf1f_evpbv._.js",
  "server/chunks/[root-of-the-server]__0zxl2i7jc-4yy._.js"
].map((chunk) => __turbopack_context__.l(chunk))).then(() => {
        return parentImport("[project]/src/instrumentation-node.ts [instrumentation] (ecmascript)");
    });
});
}),
];