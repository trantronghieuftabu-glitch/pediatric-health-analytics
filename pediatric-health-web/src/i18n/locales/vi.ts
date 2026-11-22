import eureka from './eureka.vi';
import graduation from './graduation.vi';
export default {...graduation,...eureka,'brand.name':graduation['brand.name'],'brand.tagline':graduation['brand.tagline'],
  'settings.permissions.catalogError': 'Không thể tải đầy đủ danh mục vai trò và quyền. Các lựa chọn chưa lưu vẫn được giữ lại.',
  'settings.permissions.retryCatalog': 'Tải lại danh mục quyền',
};
