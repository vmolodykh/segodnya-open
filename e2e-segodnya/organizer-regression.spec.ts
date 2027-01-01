import { test, expect } from '@playwright/test';
test('categories inside All tasks filter and reset; task deletion can be undone', async ({page})=>{
 await page.setViewportSize({width:1280,height:900});
 await page.route(/firebaseio\.com|firebasedatabase\.app|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|segodnya-reminder-push\..*\.workers\.dev/i,r=>r.abort());
 await page.goto('/');await page.locator('#newNote').waitFor({state:'attached'});
 await page.locator('.rail [data-view="all"]').click();await page.locator('#filterMoreBtn').click();await page.getByRole('button',{name:'Управление категориями'}).click();await page.locator('#newManagedCategory').click();
 await page.locator('#managedCategoryName').fill('Test category');await page.locator('#categoryManagementCreateForm').getByRole('button',{name:'Создать'}).click();await page.locator('#closeCategoryManagement').click();
 await page.locator('.rail [data-view="today"]').click();await page.locator('#todayQuick').fill('Synthetic task for undo');await page.locator('#todayQuick').press('Enter');
 const row=page.locator('#todayList .task').filter({hasText:'Synthetic task for undo'});await row.locator('.task-more summary').click();await row.locator('.task-category').selectOption({label:'Test category'});
 await row.locator('[data-action="move-all"]').click();await page.locator('.rail [data-view="all"]').click();
 await page.locator('#filterMoreBtn').click();await page.locator('#categoryFilter button[data-category]').filter({hasText:'Test category'}).click();await expect(page.locator('#allList .task:visible')).toHaveCount(1);
 await page.getByRole('button',{name:'Сбросить фильтры',exact:true}).click();await expect(page.locator('#allList .task:visible')).toHaveCount(1);
 await page.locator('#allList .task-more summary').click();await page.locator('#allList .task [data-action="delete-row"]').click();await page.locator('dialog[aria-labelledby=removal-heading]').getByRole('button',{name:'Удалить',exact:true}).click();await page.locator('#snackbarAction').click();await expect(page.locator('#allList .task')).toContainText('Synthetic task for undo');
});
