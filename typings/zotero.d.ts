// Zotero 9.0+ (DB schema 125) stores whether the signed-in user owns or
// administers a group library; zotero-types does not declare it yet.
declare namespace _ZoteroTypes {
  namespace Library {
    interface LibraryAbstract {
      isAdmin: boolean;
    }
  }
}

// Zotero.Style is provided by xpcom/style.js but missing in zotero-types.
declare namespace Zotero {
  class Style {
    constructor(code: string, path?: string);
    styleID: string;
  }
}
