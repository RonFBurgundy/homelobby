import 'react';

declare module 'react' {
  // React 18 warns on camelCase `fetchPriority` at runtime while expecting lowercase `fetchpriority`.
  interface ImgHTMLAttributes<T> {
    fetchpriority?: 'high' | 'low' | 'auto';
  }
}
