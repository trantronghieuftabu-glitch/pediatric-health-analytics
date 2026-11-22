import eureka from './eureka.en';
import graduation from './graduation.en';
export default {...graduation,...eureka,'brand.name':graduation['brand.name'],'brand.tagline':graduation['brand.tagline'],
  'settings.permissions.catalogError': 'The roles and permissions catalog could not be fully loaded. Unsaved selections have been kept.',
  'settings.permissions.retryCatalog': 'Retry permissions catalog',
};
