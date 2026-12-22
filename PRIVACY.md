# Privacy and permissions

Tempo has no analytics, accounts or relay server. Requests go to the URLs you choose and their redirects. The destination can see ordinary request metadata such as your IP address. Opening a page in Chrome also loads that site's own content.

| Permission | Purpose |
| --- | --- |
| activeTab and scripting | Scan a page when invoked, or highlight a selected button. Tempo reads link addresses, labels and related attributes. |
| contextMenus | Add page and link actions to Chrome's right-click menu. |
| storage | Pass results to the Tempo tab via session storage. An opaque key goes in the tab address. The result is removed after retrieval or cleared when the session ends. |
| Optional HTTPS site access | Check pasted pages and files and request byte ranges on the selected host. |
| Optional downloads | Display recent and active downloads, pause or resume items, reveal files and start ordinary Chrome downloads. |
| Optional downloads.open | Open a supported completed file after user confirmation. |

Manage optional permissions in **Manage permissions**. Finish active transfers before revoking access. Chrome retains its own download history and handles sign-in cookies on native downloads. Tempo's own fetch requests omit credentials. Copying a link can put a private or expiring URL on your clipboard.

Tempo writes parallel downloads to a location selected in the browser's save dialog. Canceling may leave an empty file. Range and version checks help avoid mixing different revisions of a file. They cannot verify that a file is safe to run. Check the source and publisher before opening downloaded software.
