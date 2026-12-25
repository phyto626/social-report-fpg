/**
 * 數據分析模組
 * 負責計算 KPI 與資料缺漏；報告上的文字與排名在 report-content.js
 */

class DataAnalyzer {
  constructor(data, brandKey) {
    this.pageInfo = data.pageInfo;
    this.posts = data.posts;
    this.startDate = data.startDate;
    this.endDate = data.endDate;
    // brandKey 優先判斷品牌；若未傳入則 fallback 至 pageInfo.name
    this.brandKey = (brandKey || '').toLowerCase();
    
    // 沒有起訖日時（例如模擬資料）以年月代替
    if (this.startDate) {
      this.year = parseInt(this.startDate.split('-')[0], 10);
      this.month = parseInt(this.startDate.split('-')[1], 10);
    } else {
      this.year = data.year || new Date().getFullYear();
      this.month = data.month || new Date().getMonth() + 1;
    }
  }

  /** 缺觸及的貼文數，用來判斷數字能不能比較 */
  computeDataQuality() {
    return {
      postCount: this.posts.length,
      zeroReachCount: this.posts.filter((p) => !p.reach).length,
    };
  }

  /**
   * 執行完整分析流程
   */
  analyze() {
    const kpi = this.calculateKPIs();
    const dataQuality = this.computeDataQuality();

    return {
      pageInfo: this.pageInfo,
      brandKey: this.brandKey,
      year: this.year,
      month: this.month,
      startDate: this.startDate,
      endDate: this.endDate,
      kpi,
      posts: this.posts,
      dataQuality,
    };
  }

  /**
   * 計算 KPI 指標
   */
  calculateKPIs() {
    const totalPosts = this.posts.length;
    const followersCount = this.pageInfo.followersCount;
    const totalReach = this.posts.reduce((sum, p) => sum + p.reach, 0);
    const totalEngagement = this.posts.reduce((sum, p) => sum + p.totalEngagement, 0);
    const avgEngagement = totalPosts > 0 ? Math.round(totalEngagement / totalPosts) : 0;

    // 整體互動率
    const overallEngagementRate = totalReach > 0 ? totalEngagement / totalReach : 0;

    return {
      totalPosts,
      followersCount,
      totalReach,
      totalEngagement,
      avgEngagement,
      overallEngagementRate,
    };
  }
}

module.exports = DataAnalyzer;
