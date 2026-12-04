// Il primo passaggio dall'upload API a cf è autorizzabile solo sulla release storica verificata.
export function isKnownApiUploadedPianteeVersion(version) {
  return version?.id === "de0b302e-6168-44d5-9eee-cf97640edadc" &&
    version?.annotations?.["workers/commit_sha"] === "f9eddd1a5d9b9c6b5ed6b02c3d3ea6a6232c5837" &&
    version?.annotations?.["workers/message"] === "Piantee Kinde JWKS redirect compatibility fix (#69)" &&
    version?.annotations?.["workers/triggered_by"] === "version_upload";
}
