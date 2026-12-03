// Minimal types for the parts of pdfmake 0.3 (server build) that the report builder uses.
declare module "pdfmake" {
  type FontBytes = Buffer | string;
  interface FontFamily {
    normal: FontBytes;
    bold: FontBytes;
    italics: FontBytes;
    bolditalics: FontBytes;
  }
  interface OutputDocument {
    getBuffer(): Promise<Buffer>;
  }
  interface PdfMake {
    setFonts(fonts: Record<string, FontFamily>): void;
    setUrlAccessPolicy(policy: (url: string) => boolean): void;
    setLocalAccessPolicy(policy: (path: string) => boolean): void;
    createPdf(doc: object, options?: object): OutputDocument;
  }
  const pdfmake: PdfMake;
  export default pdfmake;
}
